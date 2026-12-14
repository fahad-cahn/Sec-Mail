import {
  SAME_DOMAIN,
  ageText,
  fetchCode,
  linkHost,
  markUsed,
  problemsText,
  senderText,
  siteOf,
} from "./lib.js";

const $ = (id) => document.getElementById(id);
let tab;
let current;

function showOnly(...ids) {
  for (const id of ["waiting", "result", "problem", "fill", "open", "copy", "again"]) {
    $(id).hidden = !ids.includes(id);
  }
}

function say(text, className = "muted") {
  $("note").textContent = text;
  $("note").className = className;
}

function fail(text) {
  $("problem").textContent = text;
  showOnly("problem", "again");
  $("again").textContent = "Try again";
}

async function copy() {
  try {
    await navigator.clipboard.writeText(current.code);
    say("Copied to the clipboard.", "ok");
  } catch {
    say("Could not copy. Select the code and press Ctrl+C.", "warn");
  }
}

async function load(skipUsed) {
  showOnly("waiting");
  try {
    const site = siteOf(tab?.url ?? "");
    const result = await fetchCode(site, { wait: 30, skipUsed });
    const host = result.link ? linkHost(result.link) : "";
    if (!result.code && !host) {
      fail(`No new code arrived by email.${problemsText(result.problems)}`);
      return;
    }

    current = result;
    const trusted = result.site_match >= SAME_DOMAIN;
    $("from").textContent = senderText(result);
    $("when").textContent = `${ageText(result.age_seconds)} · ${result.account}`;
    $("again").textContent = "Next";
    $("code").hidden = !result.code;
    $("linkbox").hidden = Boolean(result.code);

    if (result.code) {
      $("code").textContent = result.code;
      showOnly("result", "copy", "again", ...(trusted && tab?.id ? ["fill"] : []));
      $("copy").className = trusted && tab?.id ? "" : "primary";
      await copy();
      if (!trusted && site) {
        say("Copied. The sender is not this site, so check before you paste.", "warn");
      }
    } else {
      $("linkhost").textContent = host;
      showOnly("result", "open", "again");
      say(trusted || !site ? "" : "The sender is not this site, so check the address first.", "warn");
    }
    await markUsed(result.key);
  } catch (error) {
    fail(error.message);
  }
}

$("copy").addEventListener("click", copy);
$("again").addEventListener("click", () => load(true));
$("fill").addEventListener("click", async () => {
  const answer = await chrome.runtime.sendMessage({
    type: "mailcode-fill-tab",
    tabId: tab.id,
    code: current.code,
    text: `From ${senderText(current)}`,
  });
  if (answer?.filled) window.close();
  else say("No code field was found on this page. Paste the code instead.", "warn");
});
$("open").addEventListener("click", async () => {
  await chrome.tabs.create({ url: current.link });
  window.close();
});
$("settings").addEventListener("click", () => chrome.runtime.openOptionsPage());

[tab] = await chrome.tabs.query({ active: true, currentWindow: true });
load(false);
