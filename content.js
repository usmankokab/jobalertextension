(() => {
  const manualScanFlag = "__freelancerJobAlertManualScanPending";
  const initializedFlag = "__freelancerJobAlertContentInitialized";
  const manualScanPending = globalThis[manualScanFlag] === true;
  delete globalThis[manualScanFlag];
  if (globalThis[initializedFlag]) return;
  globalThis[initializedFlag] = true;

const PROJECT_PATH = /^\/projects\/[^/]+\/[^/?#]+/i;
const BIDS_PATTERN = /\b(\d[\d,]*)\s+(?:bids?|proposals?|offers?)\b/i;
let scanTimer;
let scanInProgress;
let scanPending = false;
let retryPending = false;
let detailRetryTimer;
let detailRetryAt = Number.POSITIVE_INFINITY;
let notificationCycleId = createNotificationCycleId();

function createNotificationCycleId() {
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function cleanText(value) {
  return (value || "").replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();
}

function extractPostedAt(text) {
  const match = cleanText(text).match(
    /\bPosted\s+(?:on\s+)?(just now|[\d,]+\s+(?:seconds?|minutes?|hours?|days?|weeks?|months?|years?)\s+ago|\d{4}-\d{2}-\d{2}|[A-Z][a-z]+\s+\d{1,2},?\s+\d{4})\b/i
  );
  return match ? cleanText(match[1]) : "";
}

function normalizeProjectId(value) {
  try {
    const url = new URL(value, location.origin);
    if (url.hostname !== "www.freelancer.com" || !PROJECT_PATH.test(url.pathname)) {
      return String(value || "");
    }
    url.pathname = url.pathname.replace(/\/+$/, "");
    url.search = "";
    url.hash = "";
    return url.href;
  } catch {
    return String(value || "");
  }
}

function getProjectHref(anchor) {
  try {
    const url = new URL(anchor.href, location.origin);
    if (url.origin !== location.origin || !PROJECT_PATH.test(url.pathname)) {
      return null;
    }
    url.pathname = url.pathname.replace(/\/+$/, "");
    url.search = "";
    url.hash = "";
    return url.href;
  } catch {
    return null;
  }
}

function isUsefulLabel(text) {
  if (!text || text.length > 220) return false;
  return !/^(bid now|place a bid|view project|open project|see more|apply now)$/i.test(text);
}

function findProjectAnchors() {
  return Array.from(document.querySelectorAll("a[href]"))
    .map((anchor) => ({ anchor, url: getProjectHref(anchor) }))
    .filter((entry) => entry.url);
}

function findClosestListing(anchor) {
  const specificSelectors = [
    ".JobSearchCard-item",
    "[data-testid*='project']",
    "[data-testid*='job']",
    "[class*='JobSearchCard']",
    "[class*='ProjectCard']",
    "[class*='project-card']",
    "[class*='job-card']"
  ];

  for (const selector of specificSelectors) {
    const card = anchor.closest(selector);
    if (card) return card;
  }

  let bestNode = anchor;
  let bestScore = Number.POSITIVE_INFINITY;
  let node = anchor;

  for (let depth = 0; node && depth < 8; depth += 1, node = node.parentElement) {
    const text = cleanText(node.innerText || node.textContent);
    if (text.length < 50 || text.length > 6000) continue;

    const projectLinks = node.querySelectorAll("a[href]").length;
    const hasBids = BIDS_PATTERN.test(text);
    const score =
      Math.abs(text.length - 900) +
      Math.max(0, projectLinks - 4) * 600 -
      (hasBids ? 300 : 0);

    if (score < bestScore) {
      bestScore = score;
      bestNode = node;
    }
  }
  return bestNode;
}

function firstText(selectors, root = document) {
  for (const selector of selectors) {
    const element = root.querySelector(selector);
    const text = cleanText(element?.innerText || element?.textContent);
    if (text) return text;
  }
  return "";
}

function extractProjectTitle(root) {
  return firstText([
    "h1",
    "[data-testid*='project-title']",
    "[data-testid*='job-title']",
    "[class*='ProjectTitle']",
    "[class*='project-title']",
    "[class*='JobTitle']",
    "meta[property='og:title']"
  ], root) || cleanText(root.title?.replace(/\s*[|-]\s*Freelancer.*$/i, ""));
}

function extractDescription(root) {
  return firstText([
    ".Project-description",
    "[data-testid*='project-description']",
    "[data-testid*='job-description']",
    "[class*='ProjectDescription']",
    "[class*='project-description']",
    "[class*='JobDescription']",
    "[class*='job-description']",
    ".JobSearchCard-primary-description"
  ], root);
}

function extractPrice(text) {
  const match = text.match(
    /(?:[$€£₹]\s*[\d,.]+|(?:AED|AUD|CAD|EUR|GBP|INR|NZD|USD)\s*[\d,.]+)(?:\s*(?:AED|AUD|CAD|EUR|GBP|INR|NZD|USD))?(?:\s*\/\s*(?:hr|hour))?/i
  );
  return match ? cleanText(match[0]) : "";
}

function extractBudget(root, text) {
  const headings = Array.from(root.querySelectorAll("h2, h3"))
    .map((heading) => cleanText(heading.innerText || heading.textContent));
  const headingBudget = headings.find((heading) =>
    /(?:[$€£₹]\s*[\d,.]+|(?:AED|AUD|CAD|EUR|GBP|INR|NZD|USD)\s*[\d,.]+)/i.test(heading)
  );
  if (headingBudget) return headingBudget;

  const labeledBudget = text.match(
    /\b(?:(?:project\s+)?budget|fixed\s+price|hourly(?:\s+rate)?)\s*:?\s*((?:[$€£₹]\s*[\d,.]+|(?:AED|AUD|CAD|EUR|GBP|INR|NZD|USD)\s*[\d,.]+)(?:\s*(?:-|–|—|to)\s*(?:[$€£₹]\s*)?[\d,.]+)?(?:\s*(?:AED|AUD|CAD|EUR|GBP|INR|NZD|USD))?(?:\s*\/\s*(?:hr|hour))?)/i
  );
  return labeledBudget ? cleanText(labeledBudget[1]) : "";
}

function extractAverageBid(root, text) {
  const averageMatch = text.match(
    /\baverage(?:\s+bid)?\s+(?:of\s+)?((?:[$€£₹]\s*[\d,.]+|(?:AED|AUD|CAD|EUR|GBP|INR|NZD|USD)\s*[\d,.]+)(?:\s*(?:AED|AUD|CAD|EUR|GBP|INR|NZD|USD))?(?:\s*\/\s*(?:hr|hour))?)/i
  );
  if (averageMatch) return cleanText(averageMatch[1]);

  const selectors = [
    ".JobSearchCard-secondary-price",
    ".JobSearchCard-primary-price",
    "[class*='average-bid']",
    "[class*='AverageBid']",
    "[class*='avgBid']"
  ];
  for (const selector of selectors) {
    const element = root.querySelector(selector);
    const value = extractPrice(cleanText(element?.innerText || element?.textContent));
    if (value) return value;
  }

  return "";
}

function extractSkills(root, text) {
  const skillNodes = root.querySelectorAll(
    "[class~='Tag'] a, fl-link.Tag a, [class*='skill'], [class*='tag'], [data-testid*='skill'], [data-testid*='tag']"
  );
  const skills = [];
  for (const node of skillNodes) {
    const value = cleanText(node.innerText || node.textContent);
    if (value && value.length <= 60 && !skills.includes(value)) skills.push(value);
  }
  if (skills.length) return skills;

  const skillLabels = Array.from(root.querySelectorAll("*"))
    .filter((element) => /^(skills|required skills|skills and expertise)$/i.test(cleanText(element.textContent).slice(0, 30)));
  for (const label of skillLabels) {
    const container = label.parentElement;
    if (!container) continue;
    for (const candidate of container.querySelectorAll("a, span")) {
      const value = cleanText(candidate.textContent);
      if (value && value.length <= 60 && !skills.includes(value)) skills.push(value);
    }
  }
  if (skills.length) return skills.slice(0, 30);

  return [];
}

function normalizeCountry(value) {
  const normalized = cleanText(value)
    .replace(/^flag\s+of\s+/i, "")
    .replace(/\b(Australia|United States|United Kingdom|United Arab Emirates|New Zealand)\b/gi, (match) => match)
    .replace(/\b[A-Z]{2,}\b/g, (match) => match[0] + match.slice(1).toLowerCase());
  return normalized ? normalizeCountryName(normalized) : "";
}

function extractCountry(root, text = "") {
  if (!root) return "";

  const headings = Array.from(root.querySelectorAll("h2, h3"));
  const clientHeading = headings.find((heading) =>
    /^about the client$/i.test(cleanText(heading.textContent))
  );
  if (clientHeading) {
    let section = clientHeading.parentElement;
    for (let depth = 0; section && depth < 4; depth += 1) {
      const flag = section.querySelector('img[alt^="Flag of "]');
      if (flag) return normalizeCountry(flag.getAttribute("alt"));
      section = section.parentElement;
    }
  }

  const flag = root.querySelector('img[alt^="Flag of "]');
  if (flag) {
    const country = normalizeCountry(flag.getAttribute("alt"));
    if (country) return country;
  }

  const locationMatch = text.match(
    /\b(?:client\s+)?(?:country|location)\s*:?\s*([A-Z][A-Za-z .'-]{2,60})/i
  );
  if (locationMatch) {
    const location = cleanText(locationMatch[1]).split(/\s+(?:[|•·]|Posted|Bids?|Budget)\b/i)[0];
    if (!/\b(?:remote|worldwide|online|anywhere)\b/i.test(location)) {
      const parts = location.split(",");
      return normalizeCountry(parts[parts.length - 1]);
    }
  }
  return "";
}

function extractClientDetails(root, text) {
  let clientSection =
    root.querySelector("app-project-view-logged-out-client-info, app-project-view-client-info");
  const headings = Array.from(root.querySelectorAll("h2, h3"));
  const clientHeading = headings.find((heading) =>
    /^about the client$/i.test(cleanText(heading.textContent))
  );
  if (!clientSection && clientHeading) {
    clientSection = clientHeading.closest("aside") ||
      clientHeading.parentElement?.parentElement ||
      clientHeading.parentElement ||
      root;
  }
  clientSection = clientSection || root;

  const country = extractCountry(clientSection, text);
  const ratingElement = clientSection.querySelector(
    '[aria-label^="Rating:"], img[alt^="Rating:"]'
  );
  const ratingText =
    ratingElement?.getAttribute("aria-label") ||
    ratingElement?.getAttribute("alt") ||
    "";
  const ratingMatch = ratingText.match(/Rating:\s*([\d.]+)/i);
  const memberMatch = (clientSection.innerText || clientSection.textContent || "").match(
    /Member\s+since\s+([A-Za-z]+\s+\d{1,2},?\s+\d{4}|[A-Za-z]+\s+\d{4})/i
  );
  const hasVerification = Boolean(
    clientSection.querySelector('h2, h3') &&
    Array.from(clientSection.querySelectorAll("h2, h3")).some((heading) =>
      /^client verification$/i.test(cleanText(heading.textContent))
    )
  );
  const verificationLabels = [
    "Deposit made",
    "Email verified",
    "Profile complete",
    "Phone verified",
    "Payment verified"
  ];
  const clientVerification = verificationLabels.map((label) => {
    const icon = clientSection.querySelector(
      `[aria-label="${label}"], [title="${label}"], img[alt="${label}"]`
    );
    if (!icon) return null;

    const iconElement = icon.querySelector ? icon : icon.parentElement;
    const colorElement = iconElement?.matches?.("[data-color]")
      ? iconElement
      : iconElement?.querySelector("[data-color]");
    const svg = iconElement?.querySelector("svg");
    const paths = Array.from(svg?.querySelectorAll("path") || [])
      .map((path) => path.getAttribute("d"))
      .filter(Boolean);

    return {
      label,
      color: colorElement?.getAttribute("data-color") || "foreground",
      paths
    };
  }).filter(Boolean);

  return {
    country,
    clientRating: ratingMatch ? Number(ratingMatch[1]) : null,
    memberSince: memberMatch ? cleanText(memberMatch[1]) : "",
    depositMade: clientVerification.some((entry) =>
      entry.label === "Deposit made" && String(entry.color).toLowerCase() === "success"
    ),
    paymentVerified: clientVerification.some((entry) =>
      entry.label === "Payment verified" && String(entry.color).toLowerCase() === "success"
    ),
    verificationAvailable: hasVerification,
    clientVerification
  };
}

async function fetchProjectDetails(url) {
  let response;
  let html;
  let lastError;
  const maxAttempts = 3;
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 20000);
    try {
      response = await fetch(url, {
        credentials: "include",
        cache: "no-store",
        signal: controller.signal
      });
      const retryableStatus = response.status === 408 ||
        response.status === 429 ||
        response.status >= 500;
      if (retryableStatus && attempt < maxAttempts - 1) {
        await new Promise((resolve) =>
          setTimeout(resolve, getRetryDelay(response, attempt))
        );
        continue;
      }
      if (!response.ok) {
        return { ok: false, error: `Project page returned HTTP ${response.status}.` };
      }
      html = await response.text();
      break;
    } catch (error) {
      lastError = error;
      if (attempt === maxAttempts - 1) break;
      await new Promise((resolve) => setTimeout(resolve, getRetryDelay(null, attempt)));
    } finally {
      clearTimeout(timeout);
    }
  }

  if (!html) {
    return {
      ok: false,
      error: lastError?.name === "AbortError"
        ? "Project detail request timed out after 3 attempts."
        : lastError?.message === "Failed to fetch"
          ? "Network request failed after 3 attempts; the page may be temporarily unavailable."
          : lastError?.message || "Could not read the project detail page."
    };
  }

  const parsed = new DOMParser().parseFromString(html, "text/html");
  const pageText = cleanText(parsed.body?.innerText || parsed.body?.textContent);
  const title = extractProjectTitle(parsed);
  const bidsMatch = pageText.match(BIDS_PATTERN);
  const skills = extractSkills(parsed.body || parsed, pageText);
  const details = {
    ...extractClientDetails(parsed, pageText),
    title,
    bids: bidsMatch ? Number(bidsMatch[1].replace(/,/g, "")) : null,
    skills,
    description: extractDescription(parsed),
    budget: extractBudget(parsed, pageText),
    postedAt: extractPostedAt(pageText),
    averageBid: extractAverageBid(parsed, pageText)
  };
  const hasProjectData = Boolean(
    details.description ||
    details.budget ||
    details.postedAt ||
    details.averageBid ||
    details.country ||
    details.clientRating !== null ||
    details.memberSince ||
    details.verificationAvailable ||
    details.skills.length
  );
  if (!hasProjectData) {
    return {
      ok: false,
      error: "The page loaded but contained no readable project details; it may be an interstitial page."
    };
  }
  return { ok: true, details };
}

function getRetryDelay(response, attempt) {
  const retryAfter = response?.headers?.get("Retry-After") || "";
  const seconds = Number(retryAfter);
  const dateDelay = Date.parse(retryAfter) - Date.now();
  const delay = Number.isFinite(seconds) && seconds > 0
    ? seconds * 1000
    : Number.isFinite(dateDelay) && dateDelay > 0
      ? dateDelay
      : 1000 * (attempt + 1);
  return Math.min(Math.max(delay, 1000), 60000);
}

async function forEachWithConcurrency(items, limit, callback, delayBetweenItems = 0) {
  let nextIndex = 0;
  const workerCount = Math.min(limit, items.length);
  await Promise.all(Array.from({ length: workerCount }, async () => {
    while (nextIndex < items.length) {
      const index = nextIndex;
      nextIndex += 1;
      await callback(items[index]);
      if (delayBetweenItems > 0 && nextIndex < items.length) {
        await new Promise((resolve) => setTimeout(resolve, delayBetweenItems));
      }
    }
  }));
}

function scheduleDetailRetry(jobs) {
  const nextRetryAt = jobs
    .filter((job) => job.detailStatus === "unavailable")
    .map((job) => Number(job.detailRetryAfter))
    .filter((retryAt) => Number.isFinite(retryAt) && retryAt > Date.now())
    .reduce((earliest, retryAt) => Math.min(earliest, retryAt), Number.POSITIVE_INFINITY);
  if (!Number.isFinite(nextRetryAt)) {
    clearTimeout(detailRetryTimer);
    detailRetryTimer = undefined;
    detailRetryAt = Number.POSITIVE_INFINITY;
    return;
  }
  if (nextRetryAt >= detailRetryAt) return;

  clearTimeout(detailRetryTimer);
  detailRetryAt = nextRetryAt;
  detailRetryTimer = setTimeout(() => {
    detailRetryTimer = undefined;
    detailRetryAt = Number.POSITIVE_INFINITY;
    scanProjects().catch(reportScanError);
  }, Math.max(0, nextRetryAt - Date.now()));
}

function extractDetailJob(url) {
  const projectUrl = normalizeProjectId(url);
  const title = extractProjectTitle(document);

  if (!title) return null;

  const description = extractDescription(document);

  const fullText = cleanText(`${document.body?.innerText || ""}\n${description}`);
  const bidsMatch = fullText.match(BIDS_PATTERN);
  const budget = extractBudget(document, fullText);
  const postedAt = extractPostedAt(fullText);
  const averageBid = extractAverageBid(document, fullText);
  const skills = extractSkills(document.body || document, fullText);
  const clientDetails = extractClientDetails(document, fullText);

  return {
    id: projectUrl,
    url: projectUrl,
    title,
    text: cleanText([description, fullText].filter(Boolean).join("\n")),
    bids: bidsMatch ? Number(bidsMatch[1].replace(/,/g, "")) : null,
    budget,
    postedAt,
    averageBid,
    description,
    skills,
    ...clientDetails,
    detailsFetched: true,
    detailStatus: "loaded"
  };
}

function findProjectCards() {
  const entries = findProjectAnchors();
  const grouped = new Map();

  if (PROJECT_PATH.test(location.pathname)) {
    const detailUrl = `${location.origin}${location.pathname}`;
    const detail = extractDetailJob(detailUrl);
    return detail ? [detail] : [];
  }

  for (const entry of entries) {
    const anchors = grouped.get(entry.url) || [];
    anchors.push(entry.anchor);
    grouped.set(entry.url, anchors);
  }

  if (PROJECT_PATH.test(location.pathname) && grouped.size === 0) {
    const detailUrl = `${location.origin}${location.pathname}`;
    const detail = extractDetailJob(detailUrl);
    return detail ? [detail] : [];
  }

  const cards = [];
  for (const [url, anchors] of grouped) {
    const titleAnchor = anchors.find((anchor) => isUsefulLabel(cleanText(anchor.innerText || anchor.textContent)));
    if (!titleAnchor) continue;

    const card = findClosestListing(titleAnchor);
    const title = cleanText(titleAnchor.innerText || titleAnchor.textContent);
    const text = cleanText(card.innerText || card.textContent);
    const bidsMatch = text.match(BIDS_PATTERN);
    const averageBid = extractAverageBid(card, text);
    const description = extractDescription(card);
    const skills = extractSkills(card, text);
    const country = extractCountry(card, text);

    cards.push({
      id: url,
      url,
      title,
      text,
      bids: bidsMatch ? Number(bidsMatch[1].replace(/,/g, "")) : null,
      budget: extractBudget(card, text),
      postedAt: extractPostedAt(text),
      averageBid,
      description,
      skills,
      country
    });
  }
  return cards;
}

function matchesSettings(job, settings, applyCountryExclusion = true) {
  const maxBids = Number.isFinite(Number(settings.maxBids))
    ? Number(settings.maxBids)
    : 100;
  if (job.bids !== null && job.bids > maxBids) return false;

  const titleTerms = typeof settings.titleContains === "string"
    ? settings.titleContains
      .split(",")
      .map((term) => term.trim().toLowerCase())
      .filter(Boolean)
    : [];
  if (
    titleTerms.length &&
    !titleTerms.some((term) => job.title.toLowerCase().includes(term))
  ) return false;

  const skills = Array.isArray(settings.skills)
    ? settings.skills.map((skill) => skill.trim().toLowerCase()).filter(Boolean)
    : [];
  if (skills.length === 0) return false;

  const searchableText = `${job.title} ${job.text} ${(job.skills || []).join(" ")}`.toLowerCase();
  if (!skills.some((skill) => searchableText.includes(skill))) return false;

  const excludedCountries = Array.isArray(settings.excludedCountries)
    ? settings.excludedCountries.map((country) => String(country).trim().toLowerCase())
    : typeof settings.excludedCountry === "string" && settings.excludedCountry
      ? [settings.excludedCountry.trim().toLowerCase()]
      : [];
  return !applyCountryExclusion ||
    !excludedCountries.includes(String(job.country || "").trim().toLowerCase());
}

async function scanProjectsOnce(retryUnavailableDetails, cycleId) {
  const {
    alertSettings = { skills: [], maxBids: 100, excludedCountries: [] },
    matchingJobs = [],
    skippedJobIds = []
  } = await chrome.storage.local.get(["alertSettings", "matchingJobs", "skippedJobIds"]);
  const requiredSkills = Array.isArray(alertSettings.skills)
    ? alertSettings.skills.filter((skill) => typeof skill === "string" && skill.trim())
    : [];
  if (requiredSkills.length === 0) return;

  const skippedIds = new Set(skippedJobIds.map(normalizeProjectId));
  const discoveredJobs = findProjectCards().filter((job) => !skippedIds.has(job.id));
  const savedById = new Map(matchingJobs.map((job) => [job.id, job]));

  for (const job of discoveredJobs) {
    const savedJob = savedById.get(job.id);
    if (
      savedJob?.detailsFetched &&
      Array.isArray(savedJob.clientVerification) &&
      savedJob.budget !== undefined &&
      savedJob.averageBid !== undefined &&
      savedJob.description !== undefined
    ) {
      Object.assign(job, {
        country: job.country || savedJob.country,
        budget: job.budget || savedJob.budget,
        postedAt: job.postedAt || savedJob.postedAt,
        averageBid: job.averageBid || savedJob.averageBid,
        description: savedJob.description || job.description,
        clientRating: savedJob.clientRating,
        memberSince: savedJob.memberSince,
        depositMade: savedJob.depositMade,
        paymentVerified: savedJob.paymentVerified,
        verificationAvailable: savedJob.verificationAvailable,
        clientVerification: savedJob.clientVerification,
        skills: savedJob.skills,
        detailsFetched: true,
        detailStatus: savedJob.detailStatus
      });
      delete job.detailRetryAfter;
    } else if (
      savedJob?.detailStatus === "unavailable"
    ) {
      job.detailStatus = savedJob.detailStatus;
      job.detailError = savedJob.detailError;
      job.detailRetryAfter = savedJob.detailRetryAfter;
    }
  }

  const candidateJobs = discoveredJobs.filter((job) =>
    matchesSettings(job, alertSettings, false)
  );

  if (PROJECT_PATH.test(location.pathname) === false) {
    const jobsToFetch = candidateJobs.filter((job) =>
      !job.detailsFetched &&
      (
        retryUnavailableDetails ||
        job.detailStatus !== "unavailable" ||
        !Number.isFinite(Number(job.detailRetryAfter)) ||
        Number(job.detailRetryAfter) <= Date.now()
      )
    );
    let detailRequestsBlocked = false;
    await forEachWithConcurrency(jobsToFetch, 1, async (job) => {
      if (detailRequestsBlocked) {
        job.detailStatus = "unavailable";
        job.detailError = "Freelancer denied project-detail requests (HTTP 403); remaining detail requests were skipped.";
        job.detailRetryAfter = Number.MAX_SAFE_INTEGER;
        return;
      }

      const result = await fetchProjectDetails(job.url);
      if (result.ok) {
        const listingBudget = job.budget;
        const listingCountry = job.country;
        const listingPostedAt = job.postedAt;
        Object.assign(job, result.details, {
          detailsFetched: true,
          detailStatus: "loaded"
        });
        job.budget = job.budget || listingBudget || "";
        job.country = job.country || listingCountry || "";
        job.postedAt = job.postedAt || listingPostedAt || "";
        delete job.detailRetryAfter;
      } else {
        const detailError = String(result.error || "Could not read the project detail page.");
        const statusMatch = detailError.match(/^Project page returned HTTP (\d{3})\.$/);
        const httpStatus = statusMatch ? Number(statusMatch[1]) : null;
        const projectNotFound = httpStatus === 404;
        const accessDenied = httpStatus === 403;
        if (accessDenied) detailRequestsBlocked = true;
        job.detailStatus = "unavailable";
        job.detailError = projectNotFound
          ? "Project details are no longer available (HTTP 404)."
          : accessDenied
            ? "Freelancer denied access to project details (HTTP 403)."
            : detailError;
        job.detailRetryAfter = projectNotFound || accessDenied
          ? Number.MAX_SAFE_INTEGER
          : Date.now() + 120000;
        const expectedRequestFailure =
          projectNotFound ||
          accessDenied ||
          /timed out|network request failed/i.test(detailError);
        if (!expectedRequestFailure) {
          console.warn(`Could not load details for "${job.title}": ${detailError}`);
        }
      }
    }, 900);
    scheduleDetailRetry(candidateJobs);
  }

  const jobs = candidateJobs.filter((job) => matchesSettings(job, alertSettings));
  if (PROJECT_PATH.test(location.pathname) && jobs.length) {
    const { seenJobIds = [] } = await chrome.storage.local.get("seenJobIds");
    const seenIds = new Set(seenJobIds);
    for (const job of jobs) seenIds.add(job.id);
    await chrome.storage.local.set({ seenJobIds: Array.from(seenIds) });
  }
  const response = await chrome.runtime.sendMessage({
    type: "MATCHING_JOBS_FOUND",
    jobs,
    notificationCycleId: cycleId
  });
  if (!response?.ok) throw new Error("Could not save scanned matching projects.");
}

async function scanProjects(retryUnavailableDetails = false) {
  if (scanInProgress) {
    scanPending = true;
    retryPending = retryPending || retryUnavailableDetails;
    return scanInProgress;
  }

  scanInProgress = (async () => {
    let retryThisScan = retryUnavailableDetails;
    do {
      scanPending = false;
      const currentCycleId = notificationCycleId;
      await scanProjectsOnce(retryThisScan, currentCycleId);
      retryThisScan = retryPending;
      retryPending = false;
    } while (scanPending);
  })();

  try {
    await scanInProgress;
  } finally {
    scanInProgress = null;
  }
}

function reportScanError(error) {
  if (error?.message?.includes("Extension context invalidated")) {
    clearTimeout(scanTimer);
    observer.disconnect();
    console.warn("Extension was reloaded. Refresh this Freelancer tab to resume scanning.");
    return;
  }
  console.error("Could not scan Freelancer projects:", error);
}

function scheduleScan() {
  clearTimeout(scanTimer);
  scanTimer = setTimeout(() => {
    scanProjects().catch(reportScanError);
  }, 700);
}

async function refreshMatchingJobDetails(jobId) {
  const normalizedJobId = normalizeProjectId(jobId);
  const { matchingJobs = [] } = await chrome.storage.local.get("matchingJobs");
  const job = matchingJobs.find((candidate) =>
    normalizeProjectId(candidate.id) === normalizedJobId
  );
  if (!job) throw new Error("This project is no longer in saved matches.");

  const result = await fetchProjectDetails(job.url);
  if (!result.ok) {
    throw new Error(result.error || "Could not refresh this project.");
  }

  const update = await chrome.runtime.sendMessage({
    type: "UPDATE_MATCHING_JOB_DETAILS",
    jobId: normalizedJobId,
    details: result.details
  });
  if (!update?.ok) {
    throw new Error(update?.error || "Could not save refreshed project details.");
  }
  return update.job;
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type === "REFRESH_MATCHING_JOB_DETAILS") {
    refreshMatchingJobDetails(message.jobId)
      .then((job) => sendResponse({ ok: true, job }))
      .catch((error) => {
        sendResponse({ ok: false, error: error.message || "Could not refresh this project." });
      });
    return true;
  }

  if (message?.type === "SCAN_PROJECTS") {
    notificationCycleId = createNotificationCycleId();
    scanProjects(true)
      .then(() => sendResponse({ ok: true }))
      .catch((error) => {
        reportScanError(error);
        sendResponse({ ok: false });
      });
    return true;
  }
});

const observer = new MutationObserver(scheduleScan);
observer.observe(document.documentElement, { childList: true, subtree: true });
if (!manualScanPending) scheduleScan();
})();
