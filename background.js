const JOBS_KEY = "matchingJobs";
const SETTINGS_KEY = "alertSettings";
const NOTIFICATION_URL_KEY = "notificationJobUrl";
const NOTIFICATION_JOB_ID_KEY = "notificationJobId";
const NOTIFICATION_CYCLES_KEY = "notificationCycles";
const SKIPPED_JOBS_KEY = "skippedJobIds";
const RANDOM_REFRESH_KEY = "randomRefresh";
const RANDOM_REFRESH_ALARM = "freelancer-random-refresh";
const GOOGLE_SHEETS_SETTINGS_KEY = "googleSheetsSettings";
const GOOGLE_SHEETS_STATUS_KEY = "googleSheetsSyncStatus";
const GOOGLE_SHEETS_QUEUE_KEY = "googleSheetsPendingJobs";
const GOOGLE_SHEETS_BATCH_SIZE = 50;
const GOOGLE_SHEETS_HEADERS = {
  title: "Job Title",
  matchedSkills: "Matched Skills",
  bids: "Bids",
  postUrl: "Post URL",
  budget: "Budget",
  country: "Country",
  paymentVerified: "Payment Verified",
  status: "Status"
};
const MAX_SAVED_JOBS = 100;
let jobMutationQueue = Promise.resolve();
let googleSheetsSyncQueue = Promise.resolve();

chrome.runtime.onInstalled.addListener(async () => {
  const { [SETTINGS_KEY]: settings } = await chrome.storage.local.get(SETTINGS_KEY);
  if (!settings) {
    await chrome.storage.local.set({
      [SETTINGS_KEY]: {
        titleContains: "",
        skills: [],
        alertSkills: [],
        maxBids: 100,
        excludedCountries: [],
        notificationsEnabled: true,
        soundEnabled: true
      },
      [JOBS_KEY]: [],
      [NOTIFICATION_URL_KEY]: "",
      [SKIPPED_JOBS_KEY]: []
    });
  }
  restoreRandomRefreshAlarm().catch(reportRandomRefreshError);
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type === "MATCHING_JOBS_FOUND") {
    enqueueJobMutation(() =>
      saveMatchingJobs(message.jobs, message.notificationCycleId, _sender.tab?.id)
    )
      .then(() => sendResponse({ ok: true }))
      .catch((error) => {
        console.error("Could not save matching jobs:", error);
        sendResponse({ ok: false });
      });
    return true;
  }

  if (message?.type === "GET_MATCHING_JOBS") {
    chrome.storage.local.get(JOBS_KEY)
      .then((result) => sendResponse({ jobs: result[JOBS_KEY] || [] }))
      .catch((error) => {
        console.error("Could not load matching jobs:", error);
        sendResponse({ jobs: [] });
      });
    return true;
  }

  if (message?.type === "CLEAR_MATCHING_JOBS") {
    enqueueJobMutation(async () => {
      await chrome.storage.local.set({ [JOBS_KEY]: [] });
      await chrome.action.setBadgeText({ text: "" });
    })
      .then(() => {
        sendResponse({ ok: true });
      })
      .catch((error) => {
        console.error("Could not clear matching jobs:", error);
        sendResponse({ ok: false });
      });
    return true;
  }

  if (message?.type === "SKIP_MATCHING_JOB") {
    enqueueJobMutation(() => skipMatchingJob(message.jobId))
      .then(() => sendResponse({ ok: true }))
      .catch((error) => {
        console.error("Could not permanently skip matching project:", error);
        sendResponse({ ok: false, error: "Could not skip this project." });
      });
    return true;
  }

  if (message?.type === "UPDATE_MATCHING_JOB_DETAILS") {
    enqueueJobMutation(() =>
      updateMatchingJobDetails(message.jobId, message.details)
    )
      .then((job) => sendResponse({ ok: true, job }))
      .catch((error) => {
        console.error("Could not save refreshed project details:", error);
        sendResponse({ ok: false, error: error.message || "Could not save refreshed project details." });
      });
    return true;
  }

  if (message?.type === "GET_RANDOM_REFRESH_STATE") {
    chrome.storage.local.get(RANDOM_REFRESH_KEY)
      .then((result) => sendResponse({ state: result[RANDOM_REFRESH_KEY] || { enabled: false } }))
      .catch(() => {
        sendResponse({ error: "Could not load random refresh state." });
      });
    return true;
  }

  if (message?.type === "START_RANDOM_REFRESH") {
    startRandomRefresh(message)
      .then((state) => sendResponse({ ok: true, state }))
      .catch((error) => {
        sendResponse({ ok: false, error: error.message });
      });
    return true;
  }

  if (message?.type === "STOP_RANDOM_REFRESH") {
    stopRandomRefresh()
      .then(() => sendResponse({ ok: true }))
      .catch((error) => {
        sendResponse({ ok: false, error: error.message });
      });
    return true;
  }

  if (message?.type === "TEST_DESKTOP_NOTIFICATION") {
    testDesktopNotification()
      .then((result) => sendResponse(result))
      .catch((error) => {
        console.error("Could not test desktop notifications:", error);
        sendResponse({ ok: false, error: error.message });
      });
    return true;
  }

  if (message?.type === "GET_NOTIFICATION_STATUS") {
    chrome.notifications.getPermissionLevel()
      .then((permissionLevel) => sendResponse({ permissionLevel }))
      .catch((error) => {
        console.error("Could not check desktop notification permission:", error);
        sendResponse({ error: "Could not check desktop notification permission." });
      });
    return true;
  }

  if (message?.type === "TEST_GOOGLE_SHEETS") {
    testGoogleSheetsConnection()
      .then((result) => sendResponse(result))
      .catch((error) => {
        console.error("Could not verify Google Sheets connection:", error);
        sendResponse({ ok: false, error: error.message });
      });
    return true;
  }

  if (message?.type === "SET_GOOGLE_SHEETS_SYNC_ENABLED") {
    setGoogleSheetsSyncEnabled(message.enabled === true)
      .then((result) => sendResponse(result))
      .catch((error) => {
        console.error("Could not update Google Sheets sync state:", error);
        sendResponse({
          ok: false,
          enabled: message.enabled !== true,
          error: error.message || "Could not update Google Sheets sync state."
        });
      });
    return true;
  }
});

async function startRandomRefresh({ tabId, minMinutes, maxMinutes }) {
  if (
    !Number.isInteger(tabId) ||
    !Number.isInteger(minMinutes) ||
    !Number.isInteger(maxMinutes) ||
    minMinutes < 1 ||
    maxMinutes < minMinutes
  ) {
    throw new TypeError("Enter whole-minute values with maximum at least the minimum.");
  }

  const tab = await chrome.tabs.get(tabId);
  let url;
  try {
    url = new URL(tab.url);
  } catch {
    throw new Error("The selected tab is not a Freelancer page.");
  }
  if (url.hostname !== "www.freelancer.com") {
    throw new Error("Random refresh only works on Freelancer pages.");
  }

  const state = {
    enabled: true,
    tabId,
    minMinutes,
    maxMinutes,
    nextRunAt: Date.now() + getRandomDelay(minMinutes, maxMinutes)
  };
  await chrome.storage.local.set({ [RANDOM_REFRESH_KEY]: state });
  await chrome.alarms.create(RANDOM_REFRESH_ALARM, { when: state.nextRunAt });
  return state;
}

function getRandomDelay(minMinutes, maxMinutes) {
  const minutes = Math.floor(Math.random() * (maxMinutes - minMinutes + 1)) + minMinutes;
  return minutes * 60 * 1000;
}

async function stopRandomRefresh() {
  await chrome.alarms.clear(RANDOM_REFRESH_ALARM);
  const { [RANDOM_REFRESH_KEY]: previousState = {} } =
    await chrome.storage.local.get(RANDOM_REFRESH_KEY);
  await chrome.storage.local.set({
    [RANDOM_REFRESH_KEY]: {
      enabled: false,
      minMinutes: previousState.minMinutes,
      maxMinutes: previousState.maxMinutes,
      lastError: previousState.lastError || ""
    }
  });
}

async function stopRandomRefreshAfterError(error) {
  await chrome.alarms.clear(RANDOM_REFRESH_ALARM);
  const { [RANDOM_REFRESH_KEY]: previousState = {} } =
    await chrome.storage.local.get(RANDOM_REFRESH_KEY);
  await chrome.storage.local.set({
    [RANDOM_REFRESH_KEY]: {
      enabled: false,
      minMinutes: previousState.minMinutes,
      maxMinutes: previousState.maxMinutes,
      lastError: error?.message || "The tab could not be refreshed."
    }
  });
}

chrome.runtime.onStartup.addListener(() => {
  restoreRandomRefreshAlarm().catch(reportRandomRefreshError);
});

async function reportRandomRefreshError(error) {
  try {
    await stopRandomRefreshAfterError(error);
  } catch (saveError) {
    console.warn("Could not save the random refresh status:", saveError);
  }
}

async function restoreRandomRefreshAlarm() {
  const { [RANDOM_REFRESH_KEY]: state } =
    await chrome.storage.local.get(RANDOM_REFRESH_KEY);
  if (!state?.enabled) return;

  state.nextRunAt = Math.max(state.nextRunAt || 0, Date.now() + 30000);
  await chrome.storage.local.set({ [RANDOM_REFRESH_KEY]: state });
  await chrome.alarms.create(RANDOM_REFRESH_ALARM, { when: state.nextRunAt });
}

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === RANDOM_REFRESH_ALARM) {
    refreshRandomTab().catch(reportRandomRefreshError);
  }
});

async function refreshRandomTab() {
  const { [RANDOM_REFRESH_KEY]: state } =
    await chrome.storage.local.get(RANDOM_REFRESH_KEY);
  if (!state?.enabled) return;

  const tab = await chrome.tabs.get(state.tabId);
  const url = new URL(tab.url);
  if (url.hostname !== "www.freelancer.com") {
    throw new Error("The refresh tab is no longer a Freelancer page.");
  }

  await chrome.tabs.reload(state.tabId);
  state.nextRunAt = Date.now() + getRandomDelay(state.minMinutes, state.maxMinutes);
  await chrome.storage.local.set({ [RANDOM_REFRESH_KEY]: state });
  await chrome.alarms.create(RANDOM_REFRESH_ALARM, { when: state.nextRunAt });
}

function enqueueJobMutation(operation) {
  const task = jobMutationQueue.then(operation, operation);
  jobMutationQueue = task.catch(() => {});
  return task;
}

function normalizeProjectId(value) {
  try {
    const url = new URL(value);
    if (url.hostname !== "www.freelancer.com" || !/^\/projects\/[^/]+\/[^/?#]+/i.test(url.pathname)) {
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

async function skipMatchingJob(jobId) {
  if (typeof jobId !== "string" || !jobId) {
    throw new TypeError("A valid project ID is required.");
  }

  const [
    { [SKIPPED_JOBS_KEY]: savedSkippedIds = [] },
    { [JOBS_KEY]: savedJobs = [] },
    { [NOTIFICATION_JOB_ID_KEY]: notificationJobId = "" }
  ] = await Promise.all([
    chrome.storage.local.get(SKIPPED_JOBS_KEY),
    chrome.storage.local.get(JOBS_KEY),
    chrome.storage.local.get(NOTIFICATION_JOB_ID_KEY)
  ]);
  const normalizedJobId = normalizeProjectId(jobId);
  const skippedIds = new Set(savedSkippedIds.map(normalizeProjectId));
  skippedIds.add(normalizedJobId);
  const remainingJobs = savedJobs.filter((job) =>
    normalizeProjectId(job.id) !== normalizedJobId
  );
  await chrome.storage.local.set({
    [SKIPPED_JOBS_KEY]: Array.from(skippedIds),
    [JOBS_KEY]: remainingJobs
  });
  await chrome.action.setBadgeText({ text: remainingJobs.length ? String(remainingJobs.length) : "" });
  if (normalizeProjectId(notificationJobId) === normalizedJobId) {
    try {
      await chrome.notifications.clear("freelancer-job-alert");
    } catch (error) {
      console.warn("The project was skipped, but its visible notification could not be dismissed:", error);
    }
  }
}

async function updateMatchingJobDetails(jobId, details) {
  const normalizedJobId = normalizeProjectId(jobId);
  if (!normalizedJobId || !details || typeof details !== "object" || Array.isArray(details)) {
    throw new TypeError("Invalid refreshed project details.");
  }

  const [
    { [JOBS_KEY]: savedJobs = [] },
    { [GOOGLE_SHEETS_QUEUE_KEY]: pendingJobs = [] }
  ] = await Promise.all([
    chrome.storage.local.get(JOBS_KEY),
    chrome.storage.local.get(GOOGLE_SHEETS_QUEUE_KEY)
  ]);
  let refreshedJob;
  const updatedJobs = savedJobs.map((job) => {
    if (normalizeProjectId(job.id) !== normalizedJobId) return job;
    refreshedJob = {
      ...job,
      ...details,
      id: job.id,
      title: details.title || job.title,
      foundAt: job.foundAt,
      bids: details.bids ?? job.bids,
      budget: details.budget || job.budget || "",
      country: details.country || job.country || "",
      postedAt: details.postedAt || job.postedAt || "",
      averageBid: details.averageBid || job.averageBid || "",
      description: details.description || job.description || "",
      skills: Array.isArray(details.skills) && details.skills.length
        ? details.skills
        : job.skills,
      clientRating: details.clientRating ?? job.clientRating,
      memberSince: details.memberSince || job.memberSince || "",
      detailsFetched: true,
      detailStatus: "loaded"
    };
    if (
      details.verificationAvailable !== true &&
      details.paymentVerified !== true &&
      job.verificationAvailable === true
    ) {
      refreshedJob.depositMade = job.depositMade;
      refreshedJob.paymentVerified = job.paymentVerified;
      refreshedJob.verificationAvailable = job.verificationAvailable;
      refreshedJob.clientVerification = job.clientVerification;
    }
    delete refreshedJob.detailError;
    delete refreshedJob.detailRetryAfter;
    return refreshedJob;
  });
  if (!refreshedJob) {
    throw new Error("This project is no longer in saved matches.");
  }

  const updatedPendingJobs = (Array.isArray(pendingJobs) ? pendingJobs : [])
    .map((job) => normalizeProjectId(job.url) === normalizedJobId
      ? {
          ...job,
        title: refreshedJob.title || job.title || "",
        bids: refreshedJob.bids ?? job.bids ?? "",
          budget: refreshedJob.budget || "",
          country: refreshedJob.country || "",
          paymentVerified: typeof refreshedJob.paymentVerified === "boolean"
            ? refreshedJob.paymentVerified
            : null,
          verificationAvailable: typeof refreshedJob.verificationAvailable === "boolean"
            ? refreshedJob.verificationAvailable
            : null
        }
      : job);
  await chrome.storage.local.set({
    [JOBS_KEY]: updatedJobs,
    [GOOGLE_SHEETS_QUEUE_KEY]: updatedPendingJobs
  });
  return refreshedJob;
}

async function saveMatchingJobs(incomingJobs, cycleId, tabId) {
  if (!Array.isArray(incomingJobs)) {
    throw new TypeError("Expected matching jobs to be an array.");
  }

  const [
    { [JOBS_KEY]: existingJobs = [] },
    { [SETTINGS_KEY]: settings = {} },
    { [SKIPPED_JOBS_KEY]: skippedJobIds = [] },
    { [NOTIFICATION_CYCLES_KEY]: notificationCycles = {} }
  ] =
    await Promise.all([
      chrome.storage.local.get(JOBS_KEY),
      chrome.storage.local.get(SETTINGS_KEY),
      chrome.storage.local.get(SKIPPED_JOBS_KEY),
      chrome.storage.local.get(NOTIFICATION_CYCLES_KEY)
    ]);

  const skippedIds = new Set(skippedJobIds.map(normalizeProjectId));
  const incoming = incomingJobs
    .filter((job) => job && !skippedIds.has(normalizeProjectId(job.id)))
    .map((job) => ({ ...job, id: normalizeProjectId(job.id) }));
  const currentJobs = existingJobs
    .filter((job) => !skippedIds.has(normalizeProjectId(job.id)))
    .map((job) => ({ ...job, id: normalizeProjectId(job.id) }));
  const requiredSkills = Array.isArray(settings.skills)
    ? settings.skills.filter((skill) => typeof skill === "string" && skill.trim())
    : [];
  if (requiredSkills.length === 0) {
    await chrome.storage.local.set({ [JOBS_KEY]: [] });
    await chrome.action.setBadgeText({ text: "" });
    return;
  }

  const byId = new Map(currentJobs.map((job) => [job.id, job]));

  for (const job of incoming) {
    byId.set(job.id, { ...job, foundAt: job.foundAt || Date.now() });
  }

  const savedJobs = Array.from(byId.values())
    .sort((a, b) => b.foundAt - a.foundAt)
    .slice(0, MAX_SAVED_JOBS);
  await chrome.storage.local.set({ [JOBS_KEY]: savedJobs });
  await chrome.action.setBadgeText({ text: savedJobs.length ? String(savedJobs.length) : "" });

  const configuredAlertSkills = Array.isArray(settings.alertSkills)
    ? settings.alertSkills.filter((skill) => typeof skill === "string" && skill.trim())
    : [];
  const alertSkills = configuredAlertSkills.map((skill) => skill.trim().toLowerCase());
  const alertEnabled = settings.notificationsEnabled !== false || settings.soundEnabled !== false;
  const cycleKey = String(tabId || "unknown");
  const activeCycleId = typeof cycleId === "string" && cycleId ? cycleId : String(Date.now());
  const previousCycle = notificationCycles[cycleKey];
  const notifiedIds = previousCycle?.cycleId === activeCycleId
    ? new Set(previousCycle.notifiedJobIds || [])
    : new Set();
  const eligibleJobs = alertSkills.length
    ? incoming.filter((job) => matchesAlertSkills(job, alertSkills))
    : incoming;
  const highlightedJobs = alertSkills.length
    ? incoming
      .map((job) => ({
        ...job,
        matchedSkills: getMatchedAlertSkills(job, configuredAlertSkills)
      }))
      .filter((job) => job.matchedSkills.length > 0)
    : [];
  if (highlightedJobs.length > 0) {
    await enqueueAndSyncHighlightedJobs(highlightedJobs);
  }
  const alertJobs = eligibleJobs.filter((job) => !notifiedIds.has(job.id));

  if (!alertEnabled || alertJobs.length === 0) return;

  for (const job of alertJobs) notifiedIds.add(job.id);
  notificationCycles[cycleKey] = {
    cycleId: activeCycleId,
    notifiedJobIds: Array.from(notifiedIds)
  };
  const cycleKeys = Object.keys(notificationCycles);
  for (const oldKey of cycleKeys.slice(0, Math.max(0, cycleKeys.length - 20))) {
    delete notificationCycles[oldKey];
  }
  await chrome.storage.local.set({ [NOTIFICATION_CYCLES_KEY]: notificationCycles });

  const firstJob = alertJobs[0];
  if (settings.notificationsEnabled !== false) {
    await chrome.storage.local.set({
      [NOTIFICATION_URL_KEY]: firstJob.url,
      [NOTIFICATION_JOB_ID_KEY]: firstJob.id
    });
    try {
      await chrome.notifications.clear("freelancer-job-alert");
    } catch (error) {
      console.warn("Could not dismiss the previous Freelancer alert before showing a new one:", error);
    }
    try {
      await chrome.notifications.create("freelancer-job-alert", {
        type: "basic",
        iconUrl: chrome.runtime.getURL("icon.png"),
        title: alertJobs.length === 1 ? "Matching Freelancer job" : `${alertJobs.length} matching Freelancer jobs`,
        message: firstJob.title,
        contextMessage: alertJobs.length > 1 ? "Open the extension popup to view matches." : "Click to open the project.",
        priority: 2
      });
    } catch (error) {
      console.error("Could not display a Freelancer job notification:", error);
    }
  }
  if (settings.soundEnabled !== false) {
    playJobAlertSound().catch((error) => {
      console.warn("Matching Freelancer jobs were found, but the alert sound could not be played:", error);
    });
  }
}

async function playJobAlertSound() {
  if (!chrome.offscreen) {
    throw new Error("Offscreen audio is not supported by this Chrome version.");
  }

  const offscreenUrl = chrome.runtime.getURL("offscreen.html");
  let documentExists = false;
  if (typeof chrome.offscreen.hasDocument === "function") {
    documentExists = await chrome.offscreen.hasDocument();
  } else if (typeof chrome.runtime.getContexts === "function") {
    const contexts = await chrome.runtime.getContexts({
      contextTypes: ["OFFSCREEN_DOCUMENT"],
      documentUrls: [offscreenUrl]
    });
    documentExists = contexts.length > 0;
  }

  if (!documentExists) {
    try {
      await chrome.offscreen.createDocument({
        url: "offscreen.html",
        reasons: ["AUDIO_PLAYBACK"],
        justification: "Play a short sound for a matching Freelancer job alert."
      });
    } catch (error) {
      if (!/single offscreen|already exists/i.test(error.message || "")) {
        throw error;
      }
    }
  }

  const response = await chrome.runtime.sendMessage({ type: "PLAY_JOB_ALERT_SOUND" });
  if (!response?.ok) {
    throw new Error(response?.error || "No response from the sound player.");
  }
}

async function testDesktopNotification() {
  const permissionLevel = await chrome.notifications.getPermissionLevel();
  if (permissionLevel !== "granted") {
    return {
      ok: false,
      permissionLevel,
      error: "Chrome notifications are blocked for this extension."
    };
  }

  try {
    await chrome.notifications.clear("freelancer-notification-test");
  } catch (error) {
    console.warn("Could not dismiss the previous test notification:", error);
  }
  await chrome.notifications.create("freelancer-notification-test", {
    type: "basic",
    iconUrl: chrome.runtime.getURL("icon.png"),
    title: "Test Freelancer alert",
    message: "Desktop notifications are working.",
    priority: 2
  });

  const { [SETTINGS_KEY]: settings = {} } =
    await chrome.storage.local.get(SETTINGS_KEY);
  if (settings.soundEnabled !== false) {
    playJobAlertSound().catch((error) => {
      console.warn("Test notification was sent, but its sound could not be played:", error);
    });
  }

  return { ok: true, permissionLevel };
}

function matchesAlertSkills(job, alertSkills) {
  const searchableText = getAlertSearchableText(job);
  return alertSkills.some((skill) => searchableText.includes(skill));
}

function getMatchedAlertSkills(job, alertSkills) {
  const searchableText = getAlertSearchableText(job);
  return alertSkills.filter((skill) =>
    searchableText.includes(skill.trim().toLowerCase())
  );
}

function getAlertSearchableText(job) {
  return [
    job.title,
    job.text,
    job.description,
    ...(Array.isArray(job.skills) ? job.skills : [])
  ].join(" ").toLowerCase();
}

async function validateGoogleSheetsSettings(settings) {
  if (!settings) {
    throw new Error("Google Sheets settings are missing. Save the connection settings first.");
  }
  let endpoint;
  try {
    endpoint = new URL(settings.endpoint);
  } catch {
    throw new Error("Enter a valid Apps Script deployment URL.");
  }
  if (
    endpoint.protocol !== "https:" ||
    endpoint.hostname !== "script.google.com" ||
    !/^\/macros\/s\/[^/]+\/exec\/?$/.test(endpoint.pathname)
  ) {
    throw new Error("Use the deployed Apps Script web app URL ending in /exec.");
  }
  if (typeof settings.token !== "string" || settings.token.trim().length < 16) {
    throw new Error("The shared token must be at least 16 characters long.");
  }

  const headers = settings.headers || {};
  const requiredKeys = Object.keys(GOOGLE_SHEETS_HEADERS);
  const values = requiredKeys.map((key) =>
    typeof headers[key] === "string" ? headers[key].trim() : ""
  );
  if (values.some((value) => !value)) {
    throw new Error(`Enter a sheet heading for each of the ${requiredKeys.length} fields.`);
  }
  if (new Set(values.map((value) => value.toLocaleLowerCase())).size !== values.length) {
    throw new Error("Each configured sheet heading must be unique.");
  }
  return { endpoint: endpoint.href, token: settings.token.trim(), headers };
}

async function sendGoogleSheetsRequest(settings, payload) {
  const config = await validateGoogleSheetsSettings(settings);
  let response;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 30000);
  try {
    response = await fetch(config.endpoint, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=UTF-8" },
      body: JSON.stringify({
        ...payload,
        token: config.token,
        headers: config.headers
      }),
      cache: "no-store",
      signal: controller.signal
    });
  } catch {
    throw new Error(controller.signal.aborted
      ? "Apps Script request timed out after 30 seconds."
      : "Could not reach Apps Script. Check the deployment URL and extension network access.");
  } finally {
    clearTimeout(timeout);
  }

  let result;
  try {
    result = await response.json();
  } catch {
    throw new Error("Apps Script returned an unreadable response. Confirm the web app deployment.");
  }
  if (!response.ok || !result?.ok) {
    throw new Error(result?.error || `Apps Script request failed (${response.status}).`);
  }
  return result;
}

async function testGoogleSheetsConnection() {
  const { [GOOGLE_SHEETS_SETTINGS_KEY]: settings } =
    await chrome.storage.local.get(GOOGLE_SHEETS_SETTINGS_KEY);
  try {
    const result = await sendGoogleSheetsRequest(settings, { action: "test" });
    await chrome.storage.local.set({
      [GOOGLE_SHEETS_STATUS_KEY]: {
        ok: true,
        message: "Google Sheets connection verified.",
        updatedAt: Date.now()
      }
    });
    const syncResult = await syncPendingGoogleSheetsJobs();
    if (!syncResult.ok) {
      return {
        ok: false,
        error: `Connection verified, but queued jobs could not be synced: ${syncResult.message}`
      };
    }
    return {
      ok: true,
      message: syncResult.message || result.message || "Google Sheets connection verified."
    };
  } catch (error) {
    await chrome.storage.local.set({
      [GOOGLE_SHEETS_STATUS_KEY]: {
        ok: false,
        message: error.message,
        updatedAt: Date.now()
      }
    });
    return { ok: false, error: error.message };
  }
}

async function setGoogleSheetsSyncEnabled(enabled) {
  const { [GOOGLE_SHEETS_SETTINGS_KEY]: settings = {} } =
    await chrome.storage.local.get(GOOGLE_SHEETS_SETTINGS_KEY);
  if (enabled) {
    await validateGoogleSheetsSettings({ ...settings, enabled: true });
  }

  await chrome.storage.local.set({
    [GOOGLE_SHEETS_SETTINGS_KEY]: { ...settings, enabled }
  });
  if (!enabled) {
    const { [GOOGLE_SHEETS_QUEUE_KEY]: pendingJobs = [] } =
      await chrome.storage.local.get(GOOGLE_SHEETS_QUEUE_KEY);
    const count = Array.isArray(pendingJobs) ? pendingJobs.length : 0;
    const message = count
      ? `Google Sheets sync is paused; ${count} highlighted job${count === 1 ? " remains" : "s remain"} queued locally.`
      : "Google Sheets sync is paused.";
    await chrome.storage.local.set({
      [GOOGLE_SHEETS_STATUS_KEY]: { ok: true, message, updatedAt: Date.now() }
    });
    return { ok: true, enabled: false, message };
  }

  const syncResult = await syncPendingGoogleSheetsJobs();
  return {
    ok: syncResult.ok,
    enabled: true,
    message: syncResult.message || "Google Sheets sync is enabled.",
    error: syncResult.ok ? undefined : syncResult.message
  };
}

function serializeGoogleSheetsSync(operation) {
  const task = googleSheetsSyncQueue.then(operation, operation);
  googleSheetsSyncQueue = task.catch(() => {});
  return task;
}

function enqueueAndSyncHighlightedJobs(jobs) {
  return serializeGoogleSheetsSync(async () => {
    const { [GOOGLE_SHEETS_QUEUE_KEY]: pendingJobs = [] } =
      await chrome.storage.local.get(GOOGLE_SHEETS_QUEUE_KEY);
    const queuedByUrl = new Map(
      (Array.isArray(pendingJobs) ? pendingJobs : [])
        .map((job) => [normalizeProjectId(job.url), job])
        .filter(([url]) => url)
    );

    for (const job of jobs) {
      const url = normalizeProjectId(job.url || job.id);
      if (!url.startsWith("https://www.freelancer.com/projects/")) {
        throw new Error("A highlighted job has an invalid Freelancer project URL.");
      }
      queuedByUrl.set(url, {
        title: String(job.title || ""),
        matchedSkills: Array.isArray(job.matchedSkills) ? job.matchedSkills.join(", ") : "",
        bids: job.bids ?? "",
        url,
        budget: String(job.budget || ""),
        country: String(job.country || ""),
        paymentVerified: typeof job.paymentVerified === "boolean" ? job.paymentVerified : null,
        verificationAvailable: typeof job.verificationAvailable === "boolean"
          ? job.verificationAvailable
          : null
      });
    }

    await chrome.storage.local.set({
      [GOOGLE_SHEETS_QUEUE_KEY]: Array.from(queuedByUrl.values())
    });
    return syncPendingGoogleSheetsJobsInternal();
  });
}

function syncPendingGoogleSheetsJobs() {
  return serializeGoogleSheetsSync(syncPendingGoogleSheetsJobsInternal);
}

async function syncPendingGoogleSheetsJobsInternal() {
  const [
    { [GOOGLE_SHEETS_SETTINGS_KEY]: settings },
    { [GOOGLE_SHEETS_QUEUE_KEY]: savedQueue = [] },
    { [JOBS_KEY]: savedMatchingJobs = [] }
  ] = await Promise.all([
    chrome.storage.local.get(GOOGLE_SHEETS_SETTINGS_KEY),
    chrome.storage.local.get(GOOGLE_SHEETS_QUEUE_KEY),
    chrome.storage.local.get(JOBS_KEY)
  ]);
  const matchingJobsByUrl = new Map(
    (Array.isArray(savedMatchingJobs) ? savedMatchingJobs : [])
      .filter((job) => job && typeof job === "object")
      .map((job) => [normalizeProjectId(job.url || job.id), job])
      .filter(([url]) => url)
  );
  let pendingJobs = (Array.isArray(savedQueue) ? savedQueue : []).map((job) => {
    const savedJob = matchingJobsByUrl.get(normalizeProjectId(job.url));
    if (!savedJob) return job;
    return {
      ...job,
      budget: job.budget || savedJob.budget || "",
      country: job.country || savedJob.country || "",
      paymentVerified: typeof job.paymentVerified === "boolean"
        ? job.paymentVerified
        : savedJob.paymentVerified,
      verificationAvailable: typeof job.verificationAvailable === "boolean"
        ? job.verificationAvailable
        : savedJob.verificationAvailable
    };
  });
  if (pendingJobs.length === 0) return { ok: true, message: "" };
  await chrome.storage.local.set({ [GOOGLE_SHEETS_QUEUE_KEY]: pendingJobs });

  if (settings?.enabled !== true) {
    const paused = settings?.enabled === false;
    const message = paused
      ? `Google Sheets sync is paused; ${pendingJobs.length} highlighted job${pendingJobs.length === 1 ? " remains" : "s remain"} queued locally.`
      : `Google Sheets is not configured; ${pendingJobs.length} highlighted job${pendingJobs.length === 1 ? " is" : "s are"} queued. Enter the endpoint and shared token, then save and test the connection.`;
    await chrome.storage.local.set({
      [GOOGLE_SHEETS_STATUS_KEY]: { ok: paused, message, updatedAt: Date.now() }
    });
    return { ok: paused, message };
  }

  let totalAdded = 0;
  let totalDuplicates = 0;
  let existingPostUrls;
  let destination = "";
  try {
    while (pendingJobs.length > 0) {
      const batch = pendingJobs.slice(0, GOOGLE_SHEETS_BATCH_SIZE);
      const result = await sendGoogleSheetsRequest(settings, {
        action: "sync",
        jobs: batch
      });
      totalAdded += Number(result.added) || 0;
      totalDuplicates += Number(result.duplicates) || 0;
      if (existingPostUrls === undefined && Number.isFinite(Number(result.existingPostUrls))) {
        existingPostUrls = Number(result.existingPostUrls);
      }
      if (result.destination?.spreadsheetName && result.destination?.sheetName) {
        destination = ` in ${result.destination.spreadsheetName} / ${result.destination.sheetName}`;
      }

      const submittedUrls = new Set(batch.map((job) => normalizeProjectId(job.url)));
      const { [GOOGLE_SHEETS_QUEUE_KEY]: currentQueue = [] } =
        await chrome.storage.local.get(GOOGLE_SHEETS_QUEUE_KEY);
      pendingJobs = (Array.isArray(currentQueue) ? currentQueue : [])
        .filter((job) => !submittedUrls.has(normalizeProjectId(job.url)));
      await chrome.storage.local.set({ [GOOGLE_SHEETS_QUEUE_KEY]: pendingJobs });
    }

    const existingUrlCount = existingPostUrls === undefined
      ? ""
      : ` (${existingPostUrls} existing Post URLs before sync)`;
    const message = `Google Sheets: added ${totalAdded}, skipped ${totalDuplicates} duplicate${totalDuplicates === 1 ? "" : "s"}${destination}${existingUrlCount}.`;
    await chrome.storage.local.set({
      [GOOGLE_SHEETS_STATUS_KEY]: { ok: true, message, updatedAt: Date.now() }
    });
    return { ok: true, message };
  } catch (error) {
    const { [GOOGLE_SHEETS_QUEUE_KEY]: currentQueue = [] } =
      await chrome.storage.local.get(GOOGLE_SHEETS_QUEUE_KEY);
    const remaining = Array.isArray(currentQueue) ? currentQueue.length : pendingJobs.length;
    const message = `Google Sheets sync failed; ${remaining} highlighted job${remaining === 1 ? " remains" : "s remain"} queued: ${error.message}`;
    await chrome.storage.local.set({
      [GOOGLE_SHEETS_STATUS_KEY]: { ok: false, message, updatedAt: Date.now() }
    });
    console.error("Could not sync highlighted jobs to Google Sheets:", error);
    return { ok: false, message };
  }
}

chrome.notifications.onClicked.addListener(async (notificationId) => {
  if (notificationId === "freelancer-notification-test") {
    return;
  }
  if (notificationId !== "freelancer-job-alert") {
    return;
  }

  const [
    { [NOTIFICATION_URL_KEY]: url = "" },
    { [NOTIFICATION_JOB_ID_KEY]: jobId = "" },
    { seenJobIds = [] }
  ] = await Promise.all([
    chrome.storage.local.get(NOTIFICATION_URL_KEY),
    chrome.storage.local.get(NOTIFICATION_JOB_ID_KEY),
    chrome.storage.local.get("seenJobIds")
  ]);
  if (jobId) {
    const seenIds = new Set(seenJobIds);
    seenIds.add(jobId);
    await chrome.storage.local.set({ seenJobIds: Array.from(seenIds) });
  }
  if (url) {
    await chrome.tabs.create({ url });
  }
});
