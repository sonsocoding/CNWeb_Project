// Google Apps Script mail relay: sends the backend's mail from your Gmail over HTTPS.
// 1. script.google.com > New project, paste this file.
// 2. Project Settings > Script properties: add SECRET (a long random string).
// 3. Deploy > New deployment > Web app. Execute as: Me. Who has access: Anyone.
// 4. On the backend set MAIL_WEBHOOK_URL (the /exec URL) and MAIL_WEBHOOK_SECRET (the same string).
// A Gmail account can send to about 100 recipients a day.
function doPost(e) {
  var mail = JSON.parse(e.postData.contents);
  var secret = PropertiesService.getScriptProperties().getProperty('SECRET');
  if (!secret || mail.secret !== secret) return reply({ ok: false, error: 'forbidden' });
  MailApp.sendEmail({ to: mail.to, subject: mail.subject, body: mail.text, htmlBody: mail.html, name: 'TechNest' });
  return reply({ ok: true });
}

function reply(body) {
  return ContentService.createTextOutput(JSON.stringify(body)).setMimeType(ContentService.MimeType.JSON);
}
