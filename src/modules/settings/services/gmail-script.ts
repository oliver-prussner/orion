// Import-free on purpose: used by a client component (page JS budget).

/**
 * The Google Apps Script ollie pastes into script.google.com (issue #30). It
 * runs in ollie's own Google account every hour, finds CommSec contract-note
 * emails, and sends each PDF to Orion with the inbox key. It only reads Gmail:
 * which emails were sent is remembered in the script's own properties.
 */
export function gmailScript(endpoint: string, key: string): string {
  return `// Orion: send CommSec contract notes from Gmail to Orion.
// Run setUp once (choose setUp, then Run, then allow access). It then runs every hour.
const ORION_URL = ${JSON.stringify(endpoint)};
const ORION_KEY = ${JSON.stringify(key)};
const SEARCH = 'from:commsec.com.au subject:"CommSec -" has:attachment filename:pdf newer_than:400d';

function setUp() {
  ScriptApp.getProjectTriggers().forEach((t) => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger("sendContractNotes").timeBased().everyHours(1).create();
  sendContractNotes();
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
`;
}
