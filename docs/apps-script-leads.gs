/**
 * Hostwise: send Google Form responses to POST /api/leads.
 *
 * Attach this script to the Google FORM (not the sheet): Form > ⋮ > Apps Script.
 * Configuration lives in Script Properties (Project Settings > Script Properties), never in code:
 *   LEADS_API_URL  e.g. https://your-app.vercel.app/api/leads
 *   LEADS_SECRET   same value as LEADS_SECRET in the app's environment
 *   PROPERTY_ID    the property's id in Hostwise
 *   DEFAULT_LANG   optional, "he" (default) or "en"
 * Then run installTrigger() once. See docs/apps-script-leads.md.
 */

/**
 * Question titles in the form, per field. Matching ignores case and surrounding spaces.
 * Adjust if your form uses different titles.
 * Copy of FIELD_TITLES in src/lib/lead-fields.ts (also used by the Google Sheets sync).
 * Keep both identical: a unit test compares them.
 */
var FIELD_TITLES = {
  name: ["שם", "שם מלא", "name", "full name"],
  phone: ["טלפון", "מספר טלפון", "נייד", "phone", "phone number"],
  check_in: ["תאריך כניסה", "כניסה", "check-in", "check in", "arrival"],
  check_out: ["תאריך יציאה", "יציאה", "check-out", "check out", "departure"],
  adults: ["מבוגרים", "מספר מבוגרים", "adults"],
  children: ["ילדים", "מספר ילדים", "children"],
  infants: ["תינוקות", "מספר תינוקות", "infants"],
  lang: ["שפה", "language"],
};

var MAX_ATTEMPTS = 3;

/** Installable-trigger handler. Simple triggers cannot call external URLs, so use installTrigger(). */
function onFormSubmit(e) {
  var response = e && e.response ? e.response : getLastResponse_();
  if (!response) {
    console.warn("No form response to send");
    return;
  }
  sendResponse_(response);
}

/** Run once from the editor to create the trigger (and grant permissions). Safe to run again. */
function installTrigger() {
  var form = FormApp.getActiveForm();
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === "onFormSubmit") ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger("onFormSubmit").forForm(form).onFormSubmit().create();
  console.log("Trigger installed");
}

/** Run from the editor to resend the latest response (e.g. after fixing the configuration). */
function resendLastResponse() {
  var response = getLastResponse_();
  if (!response) throw new Error("The form has no responses yet");
  sendResponse_(response);
}

function getLastResponse_() {
  var responses = FormApp.getActiveForm().getResponses();
  return responses.length ? responses[responses.length - 1] : null;
}

function sendResponse_(response) {
  var props = PropertiesService.getScriptProperties();
  var url = props.getProperty("LEADS_API_URL");
  var secret = props.getProperty("LEADS_SECRET");
  var propertyId = props.getProperty("PROPERTY_ID");
  if (!url || !secret || !propertyId) {
    throw new Error("Missing Script Properties: LEADS_API_URL, LEADS_SECRET and PROPERTY_ID are required");
  }

  var answers = readAnswers_(response);
  var payload = {
    property_id: propertyId,
    name: answers.name || null,
    phone: answers.phone || "",
    check_in: toIsoDate_(answers.check_in),
    check_out: toIsoDate_(answers.check_out),
    adults: answers.adults || "",
    children: answers.children || "0",
    infants: answers.infants || "0",
    lang: toLang_(answers.lang, props.getProperty("DEFAULT_LANG")),
  };

  var options = {
    method: "post",
    contentType: "application/json",
    headers: { "x-leads-secret": secret },
    payload: JSON.stringify(payload),
    muteHttpExceptions: true,
  };

  // The API ignores duplicates, so retrying is safe.
  for (var attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    var res = UrlFetchApp.fetch(url, options);
    var code = res.getResponseCode();
    if (code === 200 || code === 201) {
      console.log("Lead sent (HTTP " + code + "): " + res.getContentText());
      return;
    }
    if (code < 500) {
      // 400 / 401: retrying will not help. Do not log the payload (personal data).
      throw new Error("Lead rejected (HTTP " + code + "): " + res.getContentText());
    }
    if (attempt < MAX_ATTEMPTS) Utilities.sleep(1000 * attempt);
  }
  throw new Error("Lead not sent: server error after " + MAX_ATTEMPTS + " attempts");
}

/** Maps question titles to field names using FIELD_TITLES. */
function readAnswers_(response) {
  var lookup = {};
  Object.keys(FIELD_TITLES).forEach(function (field) {
    FIELD_TITLES[field].forEach(function (title) {
      lookup[normalizeTitle_(title)] = field;
    });
  });

  var answers = {};
  response.getItemResponses().forEach(function (itemResponse) {
    var field = lookup[normalizeTitle_(itemResponse.getItem().getTitle())];
    if (!field) return;
    var value = itemResponse.getResponse();
    if (Array.isArray(value)) value = value.join(", ");
    answers[field] = String(value).trim();
  });
  return answers;
}

function normalizeTitle_(title) {
  return String(title).replace(/[*:]/g, "").trim().toLowerCase();
}

/**
 * Date questions already answer as YYYY-MM-DD. Text answers in D/M/YYYY or D.M.YYYY (Israeli order)
 * are converted. Anything else is sent as-is and the API rejects it.
 */
function toIsoDate_(value) {
  if (!value) return "";
  var s = String(value).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  var m = s.match(/^(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{4})$/);
  if (m) return m[3] + "-" + pad2_(m[2]) + "-" + pad2_(m[1]);
  return s;
}

function pad2_(n) {
  return ("0" + n).slice(-2);
}

function toLang_(value, fallback) {
  var s = String(value || "").trim().toLowerCase();
  if (s === "en" || s === "english" || s === "אנגלית") return "en";
  if (s === "he" || s === "hebrew" || s === "עברית") return "he";
  return fallback === "en" ? "en" : "he";
}
