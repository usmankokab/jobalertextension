const titleContainsInput = document.getElementById("title-contains");
const skillsInput = document.getElementById("skills");
const alertSkillsInput = document.getElementById("alert-skills");
const maxBidsInput = document.getElementById("max-bids");
const excludedCountryInput = document.getElementById("rule-excluded-country");
const searchTitleInput = document.getElementById("search-title");
const minBudgetInput = document.getElementById("min-budget");
const budgetTypeInput = document.getElementById("budget-type");
const bidsLessThanInput = document.getElementById("bids-less-than");
const resultCountryInput = document.getElementById("result-country");
const dateFilterInput = document.getElementById("date-filter");
const depositFilterInput = document.getElementById("deposit-filter");
const paymentFilterInput = document.getElementById("payment-filter");
const notificationsInput = document.getElementById("notifications");
const alertSoundInput = document.getElementById("alert-sound");
const popupSizeInput = document.getElementById("popup-size");
const rulesContent = document.getElementById("rules-content");
const rulesToggle = document.getElementById("toggle-rules");
const jobsContainer = document.getElementById("jobs");
const scanButton = document.getElementById("scan");
const status = document.getElementById("status");
const notificationStatus = document.getElementById("notification-status");
const DEFAULT_GOOGLE_SHEETS_ENDPOINT =
  "https://script.google.com/macros/s/AKfycbxV3j6sPfm_qPptLVEGm5FCNaukeg_LuWp-b1ZualohUh8L-7m0TUIh76PoA-nYNmHe/exec";
const sheetsEndpointInput = document.getElementById("sheets-endpoint");
const sheetsTokenInput = document.getElementById("sheets-token");
const sheetsSyncToggle = document.getElementById("sheets-sync-enabled");
const sheetsSyncStatus = document.getElementById("sheet-sync-status");
const sheetHeaderInputs = {
  title: document.getElementById("sheet-header-title"),
  matchedSkills: document.getElementById("sheet-header-skills"),
  bids: document.getElementById("sheet-header-bids"),
  postUrl: document.getElementById("sheet-header-url"),
  budget: document.getElementById("sheet-header-budget"),
  country: document.getElementById("sheet-header-country"),
  paymentVerified: document.getElementById("sheet-header-payment-verified"),
  status: document.getElementById("sheet-header-status")
};
const refreshMinInput = document.getElementById("refresh-min");
const refreshMaxInput = document.getElementById("refresh-max");
const randomRefreshToggle = document.getElementById("random-refresh-toggle");
const randomStatus = document.getElementById("random-status");
let seenJobIds = new Set();
let savedRequiredSkills = [];
let currentSavedJobs = [];
let resultFilterSaveQueue = Promise.resolve();
let resultFilterSaveTimer;

function populateCountryFilters() {
  for (const root of [excludedCountryInput, resultCountryInput]) {
    const picker = {
      root,
      selected: new Set(),
      render() {
        const query = this.search.value.trim().toLocaleLowerCase();
        const countries = COUNTRY_NAMES
          .filter((country) => this.selected.has(country) || country.toLocaleLowerCase().includes(query))
          .sort((a, b) => {
            const selectedOrder = Number(this.selected.has(b)) - Number(this.selected.has(a));
            return selectedOrder || a.localeCompare(b);
          });
        this.list.replaceChildren();
        if (countries.length === 0) {
          const empty = document.createElement("p");
          empty.className = "country-picker-empty";
          empty.textContent = "No countries found.";
          this.list.append(empty);
          return;
        }
        for (const country of countries) {
          const label = document.createElement("label");
          label.className = `country-option${this.selected.has(country) ? " selected" : ""}`;
          const checkbox = document.createElement("input");
          checkbox.type = "checkbox";
          checkbox.value = country;
          checkbox.checked = this.selected.has(country);
          checkbox.addEventListener("change", () => {
            if (checkbox.checked) this.selected.add(country);
            else this.selected.delete(country);
            this.updateButton();
            this.render();
            if (root === resultCountryInput) {
              saveResultFilters().catch((error) => {
                console.error("Could not save result country filters:", error);
                status.textContent = "Could not save result filters.";
              });
            }
          });
          const name = document.createElement("span");
          name.textContent = country;
          label.append(checkbox, name);
          this.list.append(label);
        }
      },
      updateButton() {
        const selected = Array.from(this.selected).sort((a, b) => a.localeCompare(b));
        const count = selected.length;
        const context = root === excludedCountryInput
          ? "before matching"
          : "from displayed results";
        const summary = count > 2
          ? `${selected.slice(0, 2).join(", ")} +${count - 2} more`
          : selected.join(", ");
        this.button.textContent = count ? summary : "Select countries";
        this.button.title = count ? selected.join(", ") : `Select countries to exclude ${context}`;
        this.button.setAttribute("aria-label", count
          ? `${selected.join(", ")} excluded ${context}`
          : `Select countries to exclude ${context}`);
      },
      getSelected() {
        return Array.from(this.selected);
      },
      setSelected(values) {
        this.selected = new Set(
          (Array.isArray(values) ? values : values ? [values] : [])
            .filter((country) => COUNTRY_NAMES.includes(country))
        );
        this.updateButton();
        this.render();
      }
    };

    const button = document.createElement("button");
    button.type = "button";
    button.className = "country-picker-trigger";
    button.setAttribute("aria-haspopup", "true");
    button.setAttribute("aria-expanded", "false");
    const panel = document.createElement("div");
    panel.className = "country-picker-panel";
    panel.hidden = true;
    const searchLabel = document.createElement("label");
    searchLabel.className = "country-picker-search-label";
    searchLabel.textContent = "Search countries";
    const search = document.createElement("input");
    search.type = "search";
    search.className = "country-picker-search";
    search.placeholder = "Type a country name";
    const list = document.createElement("div");
    list.className = "country-picker-list";
    list.setAttribute("aria-label", "Countries");
    picker.button = button;
    picker.panel = panel;
    picker.search = search;
    picker.list = list;
    searchLabel.append(search);
    panel.append(searchLabel, list);
    button.addEventListener("click", () => {
      const opening = panel.hidden;
      panel.hidden = !opening;
      button.setAttribute("aria-expanded", String(opening));
      if (opening) search.focus();
    });
    search.addEventListener("input", () => picker.render());
    search.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        panel.hidden = true;
        button.setAttribute("aria-expanded", "false");
        button.focus();
      }
    });
    root.replaceChildren(button, panel);
    root._countryPicker = picker;
    picker.updateButton();
    picker.render();
  }
}

function selectedCountries(root) {
  return root._countryPicker.getSelected();
}

function setSelectedCountries(root, values) {
  root._countryPicker.setSelected(values);
}

document.addEventListener("click", (event) => {
  for (const root of [excludedCountryInput, resultCountryInput]) {
    const picker = root._countryPicker;
    if (picker && !root.contains(event.target) && !picker.panel.hidden) {
      picker.panel.hidden = true;
      picker.button.setAttribute("aria-expanded", "false");
    }
  }
});

function isSupportedListingsPage(tabUrl) {
  try {
    const url = new URL(tabUrl);
    return url.hostname === "www.freelancer.com";
  } catch {
    return false;
  }
}

async function loadSettings() {
  const { alertSettings = { titleContains: "", skills: [], alertSkills: [], maxBids: 100, excludedCountries: [], notificationsEnabled: true, soundEnabled: true } } =
    await chrome.storage.local.get("alertSettings");
  savedRequiredSkills = Array.isArray(alertSettings.skills)
    ? alertSettings.skills
      .filter((skill) => typeof skill === "string" && skill.trim())
      .map((skill) => skill.trim())
    : [];
  titleContainsInput.value = alertSettings.titleContains || "";
  skillsInput.value = savedRequiredSkills.join(", ");
  alertSkillsInput.value = Array.isArray(alertSettings.alertSkills)
    ? alertSettings.alertSkills.join(", ")
    : "";
  maxBidsInput.value = alertSettings.maxBids;
  setSelectedCountries(
    excludedCountryInput,
    alertSettings.excludedCountries ?? alertSettings.excludedCountry
  );
  notificationsInput.checked = alertSettings.notificationsEnabled !== false;
  alertSoundInput.checked = alertSettings.soundEnabled !== false;
  updateScanAvailability();
}

async function loadGoogleSheetsSettings() {
  const { googleSheetsSettings = {}, googleSheetsSyncStatus: syncStatus } =
    await chrome.storage.local.get(["googleSheetsSettings", "googleSheetsSyncStatus"]);
  sheetsEndpointInput.value = googleSheetsSettings.endpoint || DEFAULT_GOOGLE_SHEETS_ENDPOINT;
  sheetsTokenInput.value = googleSheetsSettings.token || "";
  sheetsSyncToggle.checked = googleSheetsSettings.enabled === true;
  for (const [key, input] of Object.entries(sheetHeaderInputs)) {
    input.value = googleSheetsSettings.headers?.[key] || input.value;
  }
  if (syncStatus?.message) {
    sheetsSyncStatus.textContent = syncStatus.message;
    sheetsSyncStatus.dataset.error = String(!syncStatus.ok);
  }
}

function readGoogleSheetsSettings() {
  const endpoint = sheetsEndpointInput.value.trim();
  const token = sheetsTokenInput.value.trim();
  const headers = Object.fromEntries(
    Object.entries(sheetHeaderInputs).map(([key, input]) => [key, input.value.trim()])
  );
  if (!endpoint || !token) {
    throw new Error("Enter the Apps Script deployment URL and shared token.");
  }
  if (token.length < 16) {
    throw new Error("The shared token must be at least 16 characters long.");
  }
  if (Object.values(headers).some((value) => !value)) {
    throw new Error(`Enter a heading name for each of the ${Object.keys(sheetHeaderInputs).length} sheet fields.`);
  }
  if (new Set(Object.values(headers).map((value) => value.toLocaleLowerCase())).size !== Object.keys(headers).length) {
    throw new Error("Each configured sheet heading must be unique.");
  }
  return { enabled: sheetsSyncToggle.checked, endpoint, token, headers };
}

document.getElementById("save-sheet-settings").addEventListener("click", async (event) => {
  const button = event.currentTarget;
  button.disabled = true;
  sheetsSyncStatus.textContent = "Saving settings and verifying the sheet...";
  delete sheetsSyncStatus.dataset.error;
  try {
    const googleSheetsSettings = readGoogleSheetsSettings();
    await chrome.storage.local.set({ googleSheetsSettings });
    const result = await chrome.runtime.sendMessage({ type: "TEST_GOOGLE_SHEETS" });
    if (!result?.ok) {
      throw new Error(result?.error || "Could not verify the Google Sheets connection.");
    }
    sheetsSyncStatus.textContent =
      result.message || "Connection verified. Green matches will be added to the sheet.";
  } catch (error) {
    console.error("Could not configure Google Sheets sync:", error);
    sheetsSyncStatus.textContent = error.message || "Could not configure Google Sheets sync.";
    sheetsSyncStatus.dataset.error = "true";
  } finally {
    button.disabled = false;
  }
});

sheetsSyncToggle.addEventListener("change", async () => {
  const requestedEnabled = sheetsSyncToggle.checked;
  sheetsSyncToggle.disabled = true;
  sheetsSyncStatus.textContent = requestedEnabled
    ? "Enabling Google Sheets sync..."
    : "Pausing Google Sheets sync...";
  delete sheetsSyncStatus.dataset.error;
  try {
    const response = await chrome.runtime.sendMessage({
      type: "SET_GOOGLE_SHEETS_SYNC_ENABLED",
      enabled: requestedEnabled
    });
    if (!response) {
      throw new Error("No response from the extension background worker. Reload the extension and try again.");
    }
    if (!response.ok) {
      if (typeof response.enabled === "boolean") {
        sheetsSyncToggle.checked = response.enabled;
      } else {
        sheetsSyncToggle.checked = !requestedEnabled;
      }
      throw new Error(response.error || response.message || "Could not change Google Sheets sync state.");
    }
    sheetsSyncStatus.textContent = response.message || "Google Sheets sync state updated.";
  } catch (error) {
    console.error("Could not change Google Sheets sync state:", error);
    sheetsSyncStatus.textContent = error.message || "Could not change Google Sheets sync state.";
    sheetsSyncStatus.dataset.error = "true";
  } finally {
    sheetsSyncToggle.disabled = false;
  }
});

async function loadResultFilters() {
  const { resultFilters = {} } = await chrome.storage.local.get("resultFilters");
  searchTitleInput.value = resultFilters.searchTitle || "";
  minBudgetInput.value = resultFilters.minBudget ?? "";
  budgetTypeInput.value = resultFilters.budgetType || "any";
  bidsLessThanInput.value = resultFilters.bidsLessThan ?? "";
  setSelectedCountries(
    resultCountryInput,
    resultFilters.excludedCountries ?? resultFilters.excludedCountry
  );
  dateFilterInput.value = resultFilters.date || "all";
  depositFilterInput.value = resultFilters.depositMade || "any";
  paymentFilterInput.value = resultFilters.paymentVerified || "any";
}

async function loadPopupSize() {
  const { popupSize: savedSize } = await chrome.storage.local.get("popupSize");
  const query = new URLSearchParams(location.search);
  const querySize = query.get("size");
  const isDashboard = query.get("view") === "dashboard";
  const requestedSize = isDashboard ? querySize : savedSize === "large" ? "regular" : savedSize;
  const popupSize = normalizePopupSize(requestedSize);
  setPopupSize(popupSize);
  if (!isDashboard && savedSize !== popupSize) {
    await chrome.storage.local.set({ popupSize });
  }
}

function normalizePopupSize(size) {
  if (size === "medium" || size === "large") return size;
  if (size === "small") return "medium";
  return "regular";
}

function setPopupSize(size) {
  const validSize = ["regular", "medium", "large"].includes(size) ? size : "regular";
  document.body.dataset.size = validSize;
  popupSizeInput.value = validSize;
}

async function openDashboard(size) {
  const url = new URL(chrome.runtime.getURL("popup.html"));
  url.searchParams.set("view", "dashboard");
  url.searchParams.set("size", size);
  const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const currentSourceId = new URLSearchParams(location.search).get("sourceTabId");
  const { dashboardSourceTabId = "" } =
    await chrome.storage.local.get("dashboardSourceTabId");
  if (activeTab?.id && isSupportedListingsPage(activeTab.url || "")) {
    url.searchParams.set("sourceTabId", activeTab.id);
    await chrome.storage.local.set({ dashboardSourceTabId: activeTab.id });
  } else if (currentSourceId || dashboardSourceTabId) {
    url.searchParams.set("sourceTabId", currentSourceId || dashboardSourceTabId);
  }
  await chrome.tabs.create({ url: url.href });
  window.close();
}

async function getTargetFreelancerTab() {
  const querySourceId = new URLSearchParams(location.search).get("sourceTabId");
  const { dashboardSourceTabId = "" } =
    await chrome.storage.local.get("dashboardSourceTabId");
  const sourceTabId = Number(querySourceId || dashboardSourceTabId);
  if (Number.isInteger(sourceTabId) && sourceTabId > 0) {
    try {
      const sourceTab = await chrome.tabs.get(sourceTabId);
      if (isSupportedListingsPage(sourceTab.url || "")) return sourceTab;
    } catch (error) {
      if (/^No tab with id: \d+\.?$/.test(error?.message || "")) {
        await chrome.storage.local.remove("dashboardSourceTabId");
        const pageUrl = new URL(location.href);
        if (pageUrl.searchParams.has("sourceTabId")) {
          pageUrl.searchParams.delete("sourceTabId");
          history.replaceState(null, "", pageUrl.href);
        }
      } else {
        console.warn("Could not look up the original Freelancer tab:", error);
      }
    }
  }

  const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return activeTab?.id && isSupportedListingsPage(activeTab.url || "")
    ? activeTab
    : null;
}

async function sendFreelancerContentMessage(tabId, message) {
  try {
    return await chrome.tabs.sendMessage(tabId, message);
  } catch (error) {
    if (!/Could not establish connection|Receiving end does not exist/i.test(error?.message || "")) {
      throw error;
    }

    await chrome.scripting.executeScript({
      target: { tabId },
      world: "ISOLATED",
      func: () => {
        globalThis.__freelancerJobAlertManualScanPending = true;
      }
    });
    const [countryHelpers] = await chrome.scripting.executeScript({
      target: { tabId },
      world: "ISOLATED",
      func: () => typeof normalizeCountryName === "function"
    });
    if (!countryHelpers?.result) {
      await chrome.scripting.executeScript({
        target: { tabId },
        world: "ISOLATED",
        files: ["countries.js"]
      });
    }
    await chrome.scripting.executeScript({
      target: { tabId },
      world: "ISOLATED",
      files: ["content.js"]
    });
    return chrome.tabs.sendMessage(tabId, message);
  }
}

async function sendScanMessage(tabId) {
  return sendFreelancerContentMessage(tabId, { type: "SCAN_PROJECTS" });
}

async function loadRulesCollapsed() {
  const { rulesCollapsed = false } = await chrome.storage.local.get("rulesCollapsed");
  setRulesCollapsed(rulesCollapsed);
}

function setRulesCollapsed(collapsed) {
  rulesContent.hidden = collapsed;
  rulesToggle.textContent = collapsed ? "Expand" : "Collapse";
  rulesToggle.setAttribute("aria-expanded", String(!collapsed));
}

function addDetailLine(container, label, value) {
  const line = document.createElement("p");
  line.className = "job-detail-line";
  line.textContent = `${label}: ${value}`;
  container.append(line);
}

function parseHighlightTerms(value) {
  return value.split(",").map((term) => term.trim()).filter(Boolean);
}

function hasCurrentSavedSkills() {
  const currentSkills = parseHighlightTerms(skillsInput.value);
  return currentSkills.length > 0 &&
    currentSkills.length === savedRequiredSkills.length &&
    currentSkills.every((skill, index) =>
      skill.toLowerCase() === savedRequiredSkills[index].toLowerCase()
    );
}

function updateScanAvailability() {
  scanButton.disabled = !hasCurrentSavedSkills();
}

function appendHighlightedText(container, value, keywordTerms, notificationTerms, highlightCountries = false) {
  const text = String(value ?? "");
  const highlights = new Uint8Array(text.length);

  function markTerms(terms, level) {
    for (const term of terms) {
      const escapedTerm = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const matcher = new RegExp(`(?=(${escapedTerm}))`, "gi");
      let match;
      while ((match = matcher.exec(text)) !== null) {
        const start = match.index;
        const end = start + match[1].length;
        for (let index = start; index < end; index += 1) {
          if (highlights[index] < level) highlights[index] = level;
        }
        matcher.lastIndex = start + 1;
      }
    }
  }

  markTerms(keywordTerms, 1);
  markTerms(notificationTerms, 2);
  if (highlightCountries) {
    for (const occurrence of findCountryOccurrences(text)) {
      for (let index = occurrence.start; index < occurrence.end; index += 1) {
        highlights[index] = 3;
      }
    }
  }

  let start = 0;
  while (start < text.length) {
    const level = highlights[start];
    let end = start + 1;
    while (end < text.length && highlights[end] === level) end += 1;

    const segment = text.slice(start, end);
    if (level) {
      const highlight = document.createElement("span");
      highlight.className = level === 3
        ? "job-highlight-country"
        : level === 2
          ? "job-highlight-notification"
          : "job-highlight-keyword";
      highlight.textContent = segment;
      container.append(highlight);
    } else {
      container.append(document.createTextNode(segment));
    }
    start = end;
  }
}

async function markJobAsSeen(jobId) {
  seenJobIds.add(jobId);
  await chrome.storage.local.set({ seenJobIds: Array.from(seenJobIds) });
}

function createVerificationRow(entry) {
  const row = document.createElement("p");
  row.className = "verification-row";

  if (Array.isArray(entry.paths) && entry.paths.length) {
    const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    icon.setAttribute("viewBox", "0 0 24 24");
    icon.setAttribute("aria-hidden", "true");
    icon.classList.add("verification-icon");
    icon.style.color = entry.color === "success" ? "#058430" : "#12151b";

    for (const pathData of entry.paths) {
      const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
      path.setAttribute("d", pathData);
      icon.append(path);
    }
    row.append(icon);
  }

  const label = document.createElement("span");
  label.textContent = entry.label;
  row.append(label);
  return row;
}

function readResultFilters() {
  return {
    searchTitle: searchTitleInput.value.trim(),
    minBudget: minBudgetInput.value === "" ? null : Number(minBudgetInput.value),
    budgetType: budgetTypeInput.value,
    bidsLessThan: bidsLessThanInput.value === "" ? null : Number(bidsLessThanInput.value),
    excludedCountries: selectedCountries(resultCountryInput),
    date: dateFilterInput.value,
    depositMade: depositFilterInput.value,
    paymentVerified: paymentFilterInput.value
  };
}

function parseBudgetAmount(value) {
  const match = String(value || "").match(/\d[\d,]*(?:\.\d+)?/);
  return match ? Number(match[0].replace(/,/g, "")) : null;
}

function isVerificationGreen(job, label, legacyValue) {
  if (Array.isArray(job.clientVerification)) {
    const verification = job.clientVerification.find((entry) => entry?.label === label);
    return String(verification?.color || "").toLowerCase() === "success";
  }
  return job[legacyValue] === true;
}

function matchesResultFilters(job, filters) {
  const searchTitle = String(filters.searchTitle || "").trim().toLocaleLowerCase();
  if (searchTitle && !String(job.title || "").toLocaleLowerCase().includes(searchTitle)) return false;
  if (filters.minBudget !== null) {
    const budget = parseBudgetAmount(job.budget);
    if (budget === null || budget < filters.minBudget) return false;
  }
  const isHourly = /\/\s*(?:hr|hour)|\bhourly\b|\bper\s+hour\b/i.test(job.budget || "");
  if (filters.budgetType === "fixed" && (!job.budget || isHourly)) return false;
  if (filters.budgetType === "hourly" && !isHourly) return false;
  if (filters.bidsLessThan !== null && (job.bids === null || job.bids === undefined || job.bids >= filters.bidsLessThan)) return false;
  const excludedCountries = new Set(filters.excludedCountries.map((country) => country.toLowerCase()));
  if (excludedCountries.has(String(job.country || "").toLowerCase())) return false;
  if (
    filters.depositMade !== "any" &&
    isVerificationGreen(job, "Deposit made", "depositMade") !== (filters.depositMade === "yes")
  ) return false;
  if (
    filters.paymentVerified !== "any" &&
    isVerificationGreen(job, "Payment verified", "paymentVerified") !== (filters.paymentVerified === "yes")
  ) return false;
  if (filters.date !== "all") {
    const found = new Date(job.foundAt);
    const target = new Date();
    if (filters.date === "yesterday") target.setDate(target.getDate() - 1);
    if (
      Number.isNaN(found.getTime()) ||
      found.getFullYear() !== target.getFullYear() ||
      found.getMonth() !== target.getMonth() ||
      found.getDate() !== target.getDate()
    ) return false;
  }
  return true;
}

function matchesNotificationSkills(job, terms) {
  if (terms.length === 0) return false;
  const searchableText = [
    job.title,
    job.text,
    job.description,
    ...(Array.isArray(job.skills) ? job.skills : [])
  ].join(" ").toLocaleLowerCase();
  return terms.some((term) => searchableText.includes(term.toLocaleLowerCase()));
}

function renderJobs(jobs) {
  jobsContainer.replaceChildren();
  const filters = readResultFilters();
  const visibleJobs = jobs.filter((job) => matchesResultFilters(job, filters));
  if (visibleJobs.length === 0) {
    status.textContent = parseHighlightTerms(skillsInput.value).length
      ? jobs.length
        ? "No saved projects match these filters."
        : "No matching projects yet. Open a Freelancer listing or project page and scan it."
      : "Skills or keywords is required. Save at least one term before searching for matches.";
    return;
  }

  status.textContent = `${visibleJobs.length} of ${jobs.length} saved match${jobs.length === 1 ? "" : "es"}`;
  const keywordTerms = parseHighlightTerms(skillsInput.value);
  const notificationTerms = parseHighlightTerms(alertSkillsInput.value);
  const prioritizedJobs = visibleJobs
    .map((job) => ({ job, isNotificationMatch: matchesNotificationSkills(job, notificationTerms) }))
    .sort((a, b) => Number(b.isNotificationMatch) - Number(a.isNotificationMatch));
  for (const { job, isNotificationMatch } of prioritizedJobs) {
    const item = document.createElement("article");
    item.className = isNotificationMatch ? "job notification-match" : "job";

    const titleRow = document.createElement("div");
    titleRow.className = "job-title-row";

    const link = document.createElement("a");
    link.className = "job-title";
    link.href = job.url;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    appendHighlightedText(link, job.title, keywordTerms, notificationTerms, true);
    if (seenJobIds.has(job.id)) link.classList.add("seen");
    link.addEventListener("click", async (event) => {
      event.preventDefault();
      try {
        await markJobAsSeen(job.id);
        link.classList.add("seen");
        await chrome.tabs.create({ url: job.url });
      } catch (error) {
        console.error("Could not open or mark the project as seen:", error);
        status.textContent = "Could not open this post.";
      }
    });

    const copyButton = document.createElement("button");
    copyButton.className = "copy-url";
    copyButton.type = "button";
    copyButton.title = "Copy post URL";
    copyButton.setAttribute("aria-label", "Copy post URL");
    const copyIcon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    copyIcon.setAttribute("viewBox", "0 0 24 24");
    copyIcon.setAttribute("aria-hidden", "true");
    const copyPath = document.createElementNS("http://www.w3.org/2000/svg", "path");
    copyPath.setAttribute("d", "M8 8V5a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2h-3M5 8h9a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V10a2 2 0 0 1 2-2Z");
    copyIcon.append(copyPath);
    const copyLabel = document.createElement("span");
    copyLabel.textContent = seenJobIds.has(job.id) ? "Copied" : "Copy";
    if (seenJobIds.has(job.id)) copyButton.classList.add("copied");
    copyButton.append(copyIcon, copyLabel);
    copyButton.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(job.url);
        await markJobAsSeen(job.id);
        link.classList.add("seen");
        copyButton.classList.add("copied");
        copyLabel.textContent = "Copied";
        copyButton.title = "URL copied";
        copyButton.setAttribute("aria-label", "URL copied");
      } catch (error) {
        console.error("Could not copy project URL:", error);
        status.textContent = "Could not copy the post URL.";
      }
    });
    const refreshButton = document.createElement("button");
    refreshButton.className = "refresh-job";
    refreshButton.type = "button";
    refreshButton.textContent = "Refresh";
    refreshButton.title = "Refresh this project's details";
    refreshButton.setAttribute("aria-label", `Refresh ${job.title}`);
    refreshButton.addEventListener("click", async () => {
      refreshButton.disabled = true;
      refreshButton.textContent = "Refreshing...";
      try {
        const tab = await getTargetFreelancerTab();
        if (!tab?.id) {
          throw new Error("Open a Freelancer page before refreshing project details.");
        }
        const response = await sendFreelancerContentMessage(tab.id, {
          type: "REFRESH_MATCHING_JOB_DETAILS",
          jobId: job.id
        });
        if (!response?.ok) {
          throw new Error(response?.error || "Could not refresh this project.");
        }
        await loadJobs();
        status.textContent = `Refreshed details for "${job.title}".`;
      } catch (error) {
        console.error("Could not refresh project details:", error);
        status.textContent = error.message || "Could not refresh this project.";
        refreshButton.disabled = false;
        refreshButton.textContent = "Refresh";
      }
    });
    const skipButton = document.createElement("button");
    skipButton.className = "skip-job";
    skipButton.type = "button";
    skipButton.textContent = "Skip";
    skipButton.title = "Permanently skip this project";
    skipButton.setAttribute("aria-label", `Skip ${job.title}`);
    skipButton.addEventListener("click", async () => {
      skipButton.disabled = true;
      skipButton.textContent = "Skipping...";
      try {
        const response = await chrome.runtime.sendMessage({
          type: "SKIP_MATCHING_JOB",
          jobId: job.id
        });
        if (!response?.ok) throw new Error(response?.error || "Could not skip this project.");
        await loadJobs();
        status.textContent = "Project skipped permanently; it will not be fetched or shown again.";
      } catch (error) {
        console.error("Could not skip project:", error);
        status.textContent = error.message || "Could not skip this project.";
        skipButton.disabled = false;
        skipButton.textContent = "Skip";
      }
    });
    const foundCountries = findCountriesInText(`${job.title || ""} ${job.description || ""}`);
    const countryLabel = foundCountries.length
      ? foundCountries.join(", ")
      : job.country || "";
    if (countryLabel) {
      const countryIndicator = document.createElement("span");
      countryIndicator.className = "country-indicator";
      countryIndicator.textContent = countryLabel;
      titleRow.append(link, copyButton, refreshButton, skipButton, countryIndicator);
    } else {
      titleRow.append(link, copyButton, refreshButton, skipButton);
    }

    if (isNotificationMatch) {
      const notificationBadge = document.createElement("p");
      notificationBadge.className = "notification-match-label";
      notificationBadge.textContent = "Notification Skills match";
      item.append(notificationBadge);
    }

    const metadata = document.createElement("p");
    metadata.className = "job-meta";
    const details = [];
    if (job.bids !== null && job.bids !== undefined) {
      details.push(`${job.bids} bid${job.bids === 1 ? "" : "s"}`);
    }
    if (job.averageBid) details.push(`Average bid: ${job.averageBid}`);
    details.push(job.postedAt ? `Posted ${job.postedAt}` : "Posted time unavailable");
    metadata.textContent = details.join(" · ");

    const rating = Number.isFinite(job.clientRating)
      ? job.clientRating.toFixed(1)
      : "Not available";
    const primaryDetails = document.createElement("p");
    primaryDetails.className = "job-primary-details";
    primaryDetails.textContent =
      `Country: ${job.country || "Not available"} · Rating: ${rating} · Budget: ${job.budget || "Not available"}`;
    primaryDetails.title = primaryDetails.textContent;

    const clientDetails = document.createElement("div");
    clientDetails.className = "job-details";
    addDetailLine(clientDetails, "Member since", job.memberSince || "Not available");
    const skills = Array.isArray(job.skills) && job.skills.length
      ? job.skills.slice(0, 8).join(", ")
      : "Not available";
    const skillsLine = document.createElement("p");
    skillsLine.className = "job-detail-line";
    skillsLine.append(document.createTextNode("Skills required: "));
    appendHighlightedText(skillsLine, skills, keywordTerms, notificationTerms);
    clientDetails.append(skillsLine);

    const description = document.createElement("p");
    description.className = "job-description";
    appendHighlightedText(
      description,
      job.description || "Description not available.",
      keywordTerms,
      notificationTerms,
      true
    );
    clientDetails.append(description);

    const verificationHeading = document.createElement("p");
    verificationHeading.className = "verification-heading";
    verificationHeading.textContent = "Client Verification";
    clientDetails.append(verificationHeading);
    if (Array.isArray(job.clientVerification) && job.clientVerification.length) {
      for (const verification of job.clientVerification) {
        clientDetails.append(createVerificationRow(verification));
      }
    } else {
      addDetailLine(
        clientDetails,
        "Verification statuses",
        job.detailStatus === "unavailable" ? "Unavailable" : "Not available"
      );
    }

    if (job.detailStatus === "unavailable") {
      addDetailLine(clientDetails, "Detail scan", job.detailError || "Unavailable; scan again to retry.");
    }
    item.append(titleRow, metadata, primaryDetails, clientDetails);
    jobsContainer.append(item);
  }
}

async function clearMatchingJobs() {
  const response = await chrome.runtime.sendMessage({ type: "CLEAR_MATCHING_JOBS" });
  if (!response?.ok) throw new Error("Could not clear saved matching projects.");
}

async function loadJobs() {
  if (parseHighlightTerms(skillsInput.value).length === 0) {
    await clearMatchingJobs();
    const { seenJobIds: savedSeenJobIds = [] } = await chrome.storage.local.get("seenJobIds");
    seenJobIds = new Set(savedSeenJobIds);
    currentSavedJobs = [];
    renderJobs([]);
    return;
  }

  const [response, { seenJobIds: savedSeenJobIds = [] }] = await Promise.all([
    chrome.runtime.sendMessage({ type: "GET_MATCHING_JOBS" }),
    chrome.storage.local.get("seenJobIds")
  ]);
  seenJobIds = new Set(savedSeenJobIds);
  currentSavedJobs = response.jobs || [];
  renderJobs(currentSavedJobs);
}

function updateRandomRefreshControls(state = { enabled: false }) {
  const enabled = state.enabled === true;
  if (Number.isInteger(state.minMinutes)) refreshMinInput.value = state.minMinutes;
  if (Number.isInteger(state.maxMinutes)) refreshMaxInput.value = state.maxMinutes;
  randomRefreshToggle.dataset.running = enabled ? "true" : "false";
  randomRefreshToggle.textContent = enabled ? "Stop" : "Start";
  refreshMinInput.disabled = enabled;
  refreshMaxInput.disabled = enabled;
  randomStatus.textContent = state.lastError
    ? `Random refresh stopped: ${state.lastError}`
    : enabled && state.nextRunAt
      ? `Next refresh: ${new Date(state.nextRunAt).toLocaleString()}`
      : "";
}

async function loadRandomRefreshState() {
  const response = await chrome.runtime.sendMessage({ type: "GET_RANDOM_REFRESH_STATE" });
  if (response?.error) throw new Error(response.error);
  updateRandomRefreshControls(response?.state);
}

async function loadNotificationStatus() {
  const response = await chrome.runtime.sendMessage({ type: "GET_NOTIFICATION_STATUS" });
  notificationStatus.textContent = response?.permissionLevel === "granted"
    ? "Permission is granted. If banners are hidden, check Chrome and system notification settings."
    : "Notifications are blocked. Allow them in Chrome and your system notification settings.";
}

document.getElementById("save").addEventListener("click", async () => {
  const skills = parseHighlightTerms(skillsInput.value);
  if (skills.length === 0) {
    skillsInput.setAttribute("aria-invalid", "true");
    try {
      const { alertSettings: currentSettings = {} } =
        await chrome.storage.local.get("alertSettings");
      await chrome.storage.local.set({
        alertSettings: { ...currentSettings, skills: [] }
      });
      savedRequiredSkills = [];
      updateScanAvailability();
      await loadJobs();
      status.textContent = "Skills or keywords is required. No jobs will be searched or listed until it is filled.";
      skillsInput.focus();
    } catch (error) {
      console.error("Could not apply required Skills or keywords filter:", error);
      jobsContainer.replaceChildren();
      status.textContent = "Could not save the required filter or clear saved matches.";
    }
    return;
  }

  skillsInput.removeAttribute("aria-invalid");
  const maxBids = Number(maxBidsInput.value);
  if (!Number.isInteger(maxBids) || maxBids < 0) {
    status.textContent = "Maximum bids must be a non-negative whole number.";
    return;
  }

  const alertSkills = alertSkillsInput.value
    .split(",")
    .map((skill) => skill.trim())
    .filter(Boolean);
  const titleContains = titleContainsInput.value.trim();
  const excludedCountries = selectedCountries(excludedCountryInput);

  await chrome.storage.local.set({
    alertSettings: {
      titleContains,
      skills,
      alertSkills,
      maxBids,
      excludedCountries,
      notificationsEnabled: notificationsInput.checked,
      soundEnabled: alertSoundInput.checked
    }
  });
  savedRequiredSkills = skills;
  updateScanAvailability();
  await clearMatchingJobs();
  let saveMessage = "Rules saved.";

  const tab = await getTargetFreelancerTab();
  if (tab?.id && isSupportedListingsPage(tab.url || "")) {
    try {
      await sendScanMessage(tab.id);
    } catch (error) {
      console.error("Could not start a scan after saving rules:", error);
      saveMessage = `Rules saved, but scanning could not start: ${error.message || "reload the Freelancer tab and retry."}`;
    }
  } else {
    saveMessage = "Rules saved. Open a Freelancer listing or project page to scan it.";
  }
  await loadJobs();
  status.textContent = saveMessage;
});

skillsInput.addEventListener("input", () => {
  if (parseHighlightTerms(skillsInput.value).length > 0) {
    skillsInput.removeAttribute("aria-invalid");
  }
  updateScanAvailability();
});

popupSizeInput.addEventListener("change", async () => {
  const selectedSize = popupSizeInput.value;
  try {
    const isDashboard = new URLSearchParams(location.search).get("view") === "dashboard";
    if (selectedSize === "large" && !isDashboard) {
      await openDashboard(selectedSize);
      return;
    }
    if (selectedSize !== "large") {
      await chrome.storage.local.set({ popupSize: selectedSize });
    }
    setPopupSize(selectedSize);
  } catch (error) {
    console.error("Could not save popup size:", error);
    status.textContent = "Could not save popup size.";
  }
});

rulesToggle.addEventListener("click", async () => {
  const collapsed = !rulesContent.hidden;
  setRulesCollapsed(collapsed);
  try {
    await chrome.storage.local.set({ rulesCollapsed: collapsed });
  } catch (error) {
    console.error("Could not save Match rules visibility:", error);
    status.textContent = "Could not save Match rules visibility.";
  }
});

document.getElementById("test-notification").addEventListener("click", async () => {
  notificationStatus.textContent = "Sending test notification...";
  try {
    const response = await chrome.runtime.sendMessage({ type: "TEST_DESKTOP_NOTIFICATION" });
    if (!response) {
      throw new Error("No response from the extension background worker. Reload the extension and try again.");
    }
    if (!response.ok) {
      throw new Error(response.error || "Notification test failed. Check Chrome notification permissions.");
    }
    notificationStatus.textContent = response.permissionLevel === "granted"
      ? "Test sent. If no banner appears, allow Chrome notifications in your system notification settings."
      : "Chrome notifications are blocked. Allow them in Chrome and your system notification settings.";
  } catch (error) {
    console.error("Could not test desktop notifications:", error);
    notificationStatus.textContent = error.message || "Could not test desktop notifications.";
  }
});

scanButton.addEventListener("click", async () => {
  if (parseHighlightTerms(skillsInput.value).length === 0) {
    status.textContent = "Skills or keywords is required before scanning.";
    skillsInput.focus();
    return;
  }
  if (!hasCurrentSavedSkills()) {
    status.textContent = "Save your Skills or keywords before scanning.";
    return;
  }

  const originalLabel = scanButton.textContent;
  scanButton.textContent = "Scanning...";
  scanButton.classList.add("is-busy");
  scanButton.disabled = true;
  try {
    const tab = await getTargetFreelancerTab();
    if (!tab?.id || !isSupportedListingsPage(tab.url || "")) {
      status.textContent = "Open a Freelancer listing or project page to scan it.";
      return;
    }
    const response = await sendScanMessage(tab.id);
    if (!response?.ok) throw new Error("The scan did not complete successfully.");
    status.textContent = "Page scanned.";
    await loadJobs();
  } catch (error) {
    console.error("Could not scan this page:", error);
    status.textContent = `Could not scan this page: ${error.message || "unknown error"}`;
  } finally {
    scanButton.textContent = originalLabel;
    scanButton.classList.remove("is-busy");
    updateScanAvailability();
  }
});

function reloadTabAndWait(tabId, timeoutMs = 60000) {
  return new Promise((resolve, reject) => {
    let sawLoading = false;
    const cleanup = () => {
      clearTimeout(timeout);
      chrome.tabs.onUpdated.removeListener(onUpdated);
    };
    const onUpdated = (updatedTabId, changeInfo) => {
      if (updatedTabId !== tabId) return;
      if (changeInfo.status === "loading") sawLoading = true;
      if (sawLoading && changeInfo.status === "complete") {
        cleanup();
        resolve();
      }
    };
    const timeout = setTimeout(() => {
      cleanup();
      reject(new Error("Timed out waiting for the refreshed page to finish loading."));
    }, timeoutMs);

    chrome.tabs.onUpdated.addListener(onUpdated);
    chrome.tabs.reload(tabId).catch((error) => {
      cleanup();
      reject(error);
    });
  });
}

const refreshButton = document.getElementById("refresh");
refreshButton.addEventListener("click", async () => {
  refreshButton.textContent = "Refreshing...";
  refreshButton.classList.add("is-busy");
  refreshButton.disabled = true;
  try {
    const tab = await getTargetFreelancerTab();
    if (!tab?.id || !isSupportedListingsPage(tab.url || "")) {
      status.textContent = "Open a Freelancer page to refresh it.";
      refreshButton.textContent = "Refresh";
      refreshButton.classList.remove("is-busy");
      refreshButton.disabled = false;
      return;
    }
    await reloadTabAndWait(tab.id);
    status.textContent = "Page refreshed.";
  } catch (error) {
    status.textContent = `Could not refresh this page: ${error.message || "refresh failed."}`;
  } finally {
    refreshButton.textContent = "Refresh";
    refreshButton.classList.remove("is-busy");
    refreshButton.disabled = false;
  }
});

randomRefreshToggle.addEventListener("click", async () => {
  if (randomRefreshToggle.dataset.running === "true") {
    try {
      const response = await chrome.runtime.sendMessage({ type: "STOP_RANDOM_REFRESH" });
      if (!response?.ok) throw new Error(response?.error || "Could not stop random refresh.");
      updateRandomRefreshControls({ enabled: false });
    } catch (error) {
      randomStatus.textContent = error.message || "Could not stop random refresh.";
    }
    return;
  }

  const minMinutes = Number(refreshMinInput.value);
  const maxMinutes = Number(refreshMaxInput.value);
  if (
    !Number.isInteger(minMinutes) ||
    !Number.isInteger(maxMinutes) ||
    minMinutes < 1 ||
    maxMinutes < minMinutes
  ) {
    randomStatus.textContent = "Enter whole minutes; maximum must be at least minimum.";
    return;
  }

  const tab = await getTargetFreelancerTab();
  if (!tab?.id || !isSupportedListingsPage(tab.url || "")) {
    randomStatus.textContent = "Open a Freelancer page before starting random refresh.";
    return;
  }

  try {
    const response = await chrome.runtime.sendMessage({
      type: "START_RANDOM_REFRESH",
      tabId: tab.id,
      minMinutes,
      maxMinutes
    });
    if (!response?.ok) throw new Error(response?.error || "Could not start random refresh.");
    updateRandomRefreshControls(response.state);
  } catch (error) {
    randomStatus.textContent = error.message || "Could not start random refresh.";
  }
});

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName === "local" && changes.randomRefresh?.newValue) {
    updateRandomRefreshControls(changes.randomRefresh.newValue);
  }
  if (areaName === "local" && changes.matchingJobs?.newValue) {
    currentSavedJobs = changes.matchingJobs.newValue;
    renderJobs(currentSavedJobs);
  }
});

document.getElementById("clear").addEventListener("click", async () => {
  await clearMatchingJobs();
  await loadJobs();
});

searchTitleInput.addEventListener("input", () => {
  renderJobs(currentSavedJobs);
  clearTimeout(resultFilterSaveTimer);
  resultFilterSaveTimer = setTimeout(() => {
    saveResultFilters().catch((error) => {
      console.error("Could not save title search filter:", error);
      status.textContent = "Could not save result filters.";
    });
  }, 250);
});

searchTitleInput.addEventListener("change", () => {
  clearTimeout(resultFilterSaveTimer);
  saveResultFilters().catch((error) => {
    console.error("Could not save title search filter:", error);
    status.textContent = "Could not save result filters.";
  });
});

function validateOptionalNumber(input, wholeNumber = false) {
  if (input.value === "") return true;
  const value = Number(input.value);
  return Number.isFinite(value) && value >= 0 && (!wholeNumber || Number.isInteger(value));
}

async function saveResultFilters() {
  if (!validateOptionalNumber(minBudgetInput) || !validateOptionalNumber(bidsLessThanInput, true)) {
    status.textContent = "Min Budget must be non-negative; Bids Less Than must be a non-negative whole number.";
    return;
  }
  const save = resultFilterSaveQueue.then(async () => {
    const resultFilters = readResultFilters();
    await chrome.storage.local.set({ resultFilters });
    renderJobs(currentSavedJobs);
  });
  resultFilterSaveQueue = save.catch(() => {});
  await save;
}

for (const input of [
  minBudgetInput,
  budgetTypeInput,
  bidsLessThanInput,
  dateFilterInput,
  depositFilterInput,
  paymentFilterInput
]) {
  input.addEventListener("change", () => {
    saveResultFilters().catch((error) => {
      console.error("Could not save result filters:", error);
      status.textContent = "Could not save result filters.";
    });
  });
}

populateCountryFilters();
loadSettings()
  .then(() => loadResultFilters().then(() => loadJobs()).catch((error) => {
    console.error("Could not load matching projects:", error);
    status.textContent = "Could not load matching projects or filters.";
  }))
  .catch((error) => {
    console.error("Could not load alert settings:", error);
    status.textContent = "Could not load settings.";
  });
loadGoogleSheetsSettings().catch((error) => {
  console.error("Could not load Google Sheets settings:", error);
  sheetsSyncStatus.textContent = "Could not load Google Sheets settings.";
  sheetsSyncStatus.dataset.error = "true";
});
chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== "local" || !changes.googleSheetsSyncStatus) return;
  const syncStatus = changes.googleSheetsSyncStatus.newValue;
  sheetsSyncStatus.textContent = syncStatus?.message || "";
  sheetsSyncStatus.dataset.error = String(Boolean(syncStatus && !syncStatus.ok));
});
loadRandomRefreshState().catch((error) => {
  randomStatus.textContent = error.message || "Could not load random refresh settings.";
});
loadPopupSize().catch((error) => {
  console.error("Could not load popup size:", error);
  setPopupSize("regular");
});
loadRulesCollapsed().catch((error) => {
  console.error("Could not load Match rules visibility:", error);
  setRulesCollapsed(false);
});
loadNotificationStatus().catch((error) => {
  console.error("Could not load notification permission:", error);
  notificationStatus.textContent = "Could not check notification permissions.";
});
