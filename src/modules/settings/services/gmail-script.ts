// Import-free on purpose: used by a client component (page JS budget).

/**
 * The Google Apps Script ollie pastes into script.google.com (issue #30). It
 * runs in ollie's own Google account every hour, finds CommSec contract-note
 * emails and sends each PDF to Orion with the inbox key. It also sends CommSec
 * alert emails and emails from investor-relations senders ollie lists (issue
 * #250) as text. It only reads Gmail: which emails were sent is remembered in
 * the script's own properties.
 */
export function gmailScript(endpoint: string, key: string): string {
  return `// Orion: send CommSec contract notes from Gmail to Orion.
// Run setUp once (choose setUp, then Run, then allow access). It then runs every hour.
const ORION_URL = ${JSON.stringify(endpoint)};
const ORION_KEY = ${JSON.stringify(key)};
const ORION_EMAILS_URL = ORION_URL.replace("/contract-notes", "/emails");
const SEARCH = 'from:commsec.com.au subject:"CommSec -" has:attachment filename:pdf newer_than:400d';
// CommSec alerts (announcements, price, volume, ex-dividend) switched on for email in CommSec.
// No alert email had been seen when this was written, so the subject words are broad; newsletters come from msg.email.
const ALERT_SEARCH = "from:commsec.com.au -from:msg.email.commsec.com.au subject:(alert OR alerts OR announcement OR price OR volume OR dividend) newer_than:7d";
// Investor-relations senders to forward, e.g. ["investors@example.com"]. Leave empty for none.
const IR_SENDERS = [];

function setUp() {
  ScriptApp.getProjectTriggers().forEach((t) => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger("runOrion").timeBased().everyHours(1).create();
  runOrion();
}

function runOrion() {
  sendContractNotes();
  sendAlertEmails();
}

function sendContractNotes() {
  const props = PropertiesService.getScriptProperties();
  const sent = new Set(JSON.parse(props.getProperty("sent") || "[]"));
  let sentNow = 0;
  for (const thread of GmailApp.search(SEARCH, 0, 50)) {
    for (const message of thread.getMessages()) {
      if (sent.has(message.getId()) || sentNow >= 20) continue;
      let ok = true;
      for (const file of message.getAttachments()) {
        if (file.getContentType() !== "application/pdf") continue;
        const response = UrlFetchApp.fetch(ORION_URL, {
          method: "post",
          contentType: "application/json",
          headers: { Authorization: "Bearer " + ORION_KEY },
          muteHttpExceptions: true,
          payload: JSON.stringify({
            fileName: file.getName(),
            pdfBase64: Utilities.base64Encode(file.getBytes()),
            emailSubject: message.getSubject(),
            emailDate: message.getDate().toISOString(),
          }),
        });
        if (response.getResponseCode() !== 200) {
          ok = false;
          console.error("Orion refused " + message.getSubject() + ": " + response.getContentText());
        }
      }
      if (ok) {
        sent.add(message.getId());
        sentNow++;
      }
    }
  }
  props.setProperty("sent", JSON.stringify([...sent].slice(-2000)));
  console.log("Sent " + sentNow + " email(s) to Orion.");
}

function sendAlertEmails() {
  const props = PropertiesService.getScriptProperties();
  const sent = new Set(JSON.parse(props.getProperty("sentEmails") || "[]"));
  const searches = [ALERT_SEARCH];
  if (IR_SENDERS.length > 0) searches.push("from:(" + IR_SENDERS.join(" OR ") + ") newer_than:7d");
  let sentNow = 0;
  for (const search of searches) {
    for (const thread of GmailApp.search(search, 0, 50)) {
      for (const message of thread.getMessages()) {
        if (sent.has(message.getId()) || sentNow >= 50) continue;
        const html = message.getBody();
        const links = [...html.matchAll(/href="(https?:[^"]+)"/g)].map((m) => m[1]).slice(0, 100);
        const response = UrlFetchApp.fetch(ORION_EMAILS_URL, {
          method: "post",
          contentType: "application/json",
          headers: { Authorization: "Bearer " + ORION_KEY },
          muteHttpExceptions: true,
          payload: JSON.stringify({
            messageId: message.getId(),
            from: message.getFrom(),
            subject: message.getSubject(),
            sentAt: message.getDate().toISOString(),
            text: message.getPlainBody().slice(0, 20000),
            links: links,
          }),
        });
        if (response.getResponseCode() === 200) {
          sent.add(message.getId());
          sentNow++;
        } else {
          console.error("Orion refused " + message.getSubject() + ": " + response.getContentText());
        }
      }
    }
  }
  props.setProperty("sentEmails", JSON.stringify([...sent].slice(-5000)));
  console.log("Sent " + sentNow + " alert email(s) to Orion.");
}
`;
}
