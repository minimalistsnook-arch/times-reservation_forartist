// 연습실 예약 확정 메일을 내 지메일로 보내는 Google Apps Script
const KEY = "여기에_MAIL_SCRIPT_KEY와_같은_값";

function doPost(e) {
  let result;
  try {
    const m = JSON.parse(e.postData.contents);
    if (m.key !== KEY) {
      result = { error: "KEY" };
    } else {
      const options = { name: m.name };
      if (m.image) options.attachments = [Utilities.newBlob(Utilities.base64Decode(m.image), "image/jpeg", "guide.jpg")];
      MailApp.sendEmail(m.to, m.subject, m.text, options);
      result = { ok: true };
    }
  } catch (err) {
    result = { error: String(err.message) };
  }
  return ContentService.createTextOutput(JSON.stringify(result)).setMimeType(ContentService.MimeType.JSON);
}
