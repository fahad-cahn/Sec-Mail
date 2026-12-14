// A hidden page whose only job is to copy text for the background worker.
chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (message?.type !== "mailcode-copy" || sender.id !== chrome.runtime.id) return;
  const area = document.getElementById("text");
  area.value = message.text;
  area.select();
  reply(document.execCommand("copy"));
  area.value = "";
});
