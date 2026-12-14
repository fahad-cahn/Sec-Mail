import { SAME_DOMAIN, ageText, deliverInPage, fetchCode, markUsed, senderText, siteOf } from "./lib.js";

const $ = (id) => document.getElementById(id);
let tab;
let current;

function showOnly(...ids) {
  for (const id of ["waiting", "result", "problem", "copy", "fill", "again"]) {
    $(id).hidden = !ids.includes(id);
  }
}

async function copy() {
  await navigator.clipboard.writeText(current.code);
  $("note").textContent = "Copied.";
  $("note").className = "ok";
}

async function load(skipUsed) {
  showOnly("waiting");
  try {
    const result = await fetchCode(siteOf(tab?.url ?? ""), { wait: 30, skipUsed });
    if (!result.code) {
      const failed = Object.entries(result.problems ?? {});
      $("problem").textContent =
        "No new code arrived by email." +
        failed.map(([name, why]) => `\n${name}: ${why}`).join("");
      $("problem").style.whiteSpace = "pre-line";
      showOnly("problem", "again");
      $("again").textContent = "Try again";
      return;
    }
    current = result;
    $("code").textContent = result.code;
    $("from").textContent = `From ${senderText(result)} · ${ageText(result.age_seconds)} · ${result.account}`;
    const trusted = result.site_match >= SAME_DOMAIN;
    showOnly("result", "copy", "again", ...(trusted && tab?.id ? ["fill"] : []));
    $("again").textContent = "Get a newer one";
    await copy().catch(() => {
      $("note").textContent = "";
    });
    if (!trusted && siteOf(tab?.url ?? "")) {
      $("note").textContent += " The sender is not this site, so check before you paste.";
      $("note").className = "warn";
    }
    await markUsed(result.key);
  } catch (error) {
    $("problem").textContent = error.message;
    showOnly("problem", "again");
    $("again").textContent = "Try again";
  }
}

$("copy").addEventListener("click", copy);
$("again").addEventListener("click", () => load(true));
$("fill").addEventListener("click", async () => {
  try {
    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: deliverInPage,
      args: [{ code: current.code, fill: true, notice: `From ${senderText(current)}` }],
    });
    window.close();
  } catch {
    $("note").textContent = "This page cannot be filled in. Paste the code instead.";
    $("note").className = "warn";
  }
});
$("settings").addEventListener("click", (event) => {
  event.preventDefault();
  chrome.runtime.openOptionsPage();
});

[tab] = await chrome.tabs.query({ active: true, currentWindow: true });
load(false);
