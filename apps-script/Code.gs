const SHARED_SECRET = "replace-this-with-a-random-secret-at-least-16-characters";
const TARGET_SPREADSHEET_ID = "1n7GnQJz4di46HZeoDPumEUV-nFHTJGBzjG-3u0exN08";
const STATUS_VALUES = ["New", "Pending", "Bid Placed", "Skipped"];
const REQUIRED_HEADER_KEYS = [
  "title",
  "matchedSkills",
  "bids",
  "postUrl",
  "budget",
  "country",
  "paymentVerified",
  "status"
];

function doPost(event) {
  try {
    const request = JSON.parse(event.postData.contents);
    if (!request || request.token !== SHARED_SECRET || SHARED_SECRET.startsWith("replace-this-")) {
      return jsonResponse({ ok: false, error: "Unauthorized request." });
    }

    const spreadsheet = SpreadsheetApp.openById(TARGET_SPREADSHEET_ID);
    const sheet = spreadsheet.getSheets()[0];
    if (!sheet) {
      return jsonResponse({ ok: false, error: "The spreadsheet has no sheet tab." });
    }
    const columns = getColumnMap(sheet, request.headers);
    const destination = {
      spreadsheetName: spreadsheet.getName(),
      sheetName: sheet.getName(),
      sheetId: sheet.getSheetId()
    };

    if (request.action === "test") {
      const existingUrls = getExistingPostUrls(sheet, columns.postUrl);
      return jsonResponse({
        ok: true,
        destination,
        existingPostUrls: existingUrls.size,
        message: `Connection verified: ${destination.spreadsheetName} / ${destination.sheetName}; found ${existingUrls.size} existing Post URLs.`
      });
    }
    if (request.action !== "sync" || !Array.isArray(request.jobs)) {
      return jsonResponse({ ok: false, error: "Invalid sync request." });
    }

    const lock = LockService.getScriptLock();
    lock.waitLock(10000);
    try {
      return jsonResponse(appendNewJobs(sheet, columns, request.jobs, destination));
    } finally {
      lock.releaseLock();
    }
  } catch (error) {
    console.error(error);
    return jsonResponse({ ok: false, error: error.message || "Could not process the sheet request." });
  }
}

function getColumnMap(sheet, configuredHeaders) {
  if (!configuredHeaders || typeof configuredHeaders !== "object") {
    throw new Error("Missing configured sheet headings.");
  }
  const lastColumn = sheet.getLastColumn();
  if (lastColumn < 1) {
    throw new Error("The first row is empty; add the configured headings before syncing.");
  }
  const actualHeaders = sheet.getRange(1, 1, 1, lastColumn).getDisplayValues()[0];
  const normalizedHeaders = actualHeaders.map(normalizeHeader);
  const columns = {};
  const missing = [];

  for (const key of REQUIRED_HEADER_KEYS) {
    const configuredName = normalizeHeader(configuredHeaders[key]);
    if (!configuredName) {
      missing.push(key);
      continue;
    }
    const matches = normalizedHeaders
      .map((header, index) => header === configuredName ? index + 1 : 0)
      .filter(Boolean);
    if (matches.length !== 1) {
      missing.push(configuredHeaders[key]);
    } else {
      columns[key] = matches[0];
    }
  }

  if (missing.length) {
    throw new Error(`Missing or duplicate sheet headings: ${missing.join(", ")}.`);
  }
  return columns;
}

function getExistingPostUrls(sheet, postUrlColumn) {
  const lastRow = sheet.getLastRow();
  if (lastRow <= 1) return new Set();
  return new Set(
    sheet.getRange(2, postUrlColumn, lastRow - 1, 1).getDisplayValues()
      .flat()
      .map(normalizePostUrl)
      .filter(Boolean)
  );
}

function appendNewJobs(sheet, columns, jobs, destination) {
  const existingUrls = getExistingPostUrls(sheet, columns.postUrl);
  const existingPostUrls = existingUrls.size;

  const width = Math.max(sheet.getLastColumn(), ...Object.values(columns));
  const rows = [];
  let duplicates = 0;
  for (const job of jobs) {
    if (!job || typeof job !== "object" || !String(job.url || "").trim()) {
      throw new Error("Each job must include a Post URL.");
    }
    const url = normalizePostUrl(job.url);
    if (!url) {
      throw new Error("A job has an invalid Post URL; no jobs in this batch were added.");
    }
    if (existingUrls.has(url)) {
      duplicates += 1;
      continue;
    }
    existingUrls.add(url);
    const row = Array(width).fill("");
    row[columns.title - 1] = String(job.title || "");
    row[columns.matchedSkills - 1] = String(job.matchedSkills || "");
    row[columns.bids - 1] = job.bids === "" || job.bids === null || job.bids === undefined
      ? ""
      : Number(job.bids);
    row[columns.postUrl - 1] = url;
    row[columns.budget - 1] = String(job.budget || "");
    row[columns.country - 1] = String(job.country || "");
    row[columns.paymentVerified - 1] = job.paymentVerified === true
      ? "Yes"
      : job.paymentVerified === false && job.verificationAvailable === true
        ? "No"
        : "";
    row[columns.status - 1] = "New";
    rows.push(row);
  }

  if (rows.length) {
    const startRow = sheet.getLastRow() + 1;
    sheet.getRange(startRow, 1, rows.length, width).setValues(rows);
    const statusColumn = sheet.getRange(startRow, columns.status, rows.length, 1);
    const validation = SpreadsheetApp.newDataValidation()
      .requireValueInList(STATUS_VALUES, true)
      .setAllowInvalid(false)
      .build();
    statusColumn.setDataValidation(validation);
  }

  return {
    ok: true,
    added: rows.length,
    duplicates,
    existingPostUrls,
    destination,
    message: `Added ${rows.length} new job${rows.length === 1 ? "" : "s"}; skipped ${duplicates} duplicate${duplicates === 1 ? "" : "s"} in ${destination.spreadsheetName} / ${destination.sheetName} (${existingPostUrls} existing Post URLs before sync).`
  };
}

function normalizeHeader(value) {
  return String(value || "").trim().toLocaleLowerCase();
}

function normalizePostUrl(value) {
  const match = String(value || "").trim().match(
    /^https:\/\/www\.freelancer\.com(?::443)?(\/[^?#]*)?(?:[?#][\s\S]*)?$/i
  );
  if (!match) return "";
  const path = (match[1] || "/").replace(/\/+$/, "") || "/";
  return `https://www.freelancer.com${path}`;
}

function jsonResponse(value) {
  return ContentService.createTextOutput(JSON.stringify(value))
    .setMimeType(ContentService.MimeType.JSON);
}
