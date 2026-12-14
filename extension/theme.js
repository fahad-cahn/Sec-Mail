// Applies the chosen look (light, dark, or whatever the computer uses) to an
// extension page. Loaded in the page's head so the right colours are there
// from the first moment; the last choice is kept in localStorage for that.
(() => {
  const apply = (theme) => {
    if (theme === "light" || theme === "dark") document.documentElement.dataset.theme = theme;
    else delete document.documentElement.dataset.theme;
  };
  apply(localStorage.getItem("mailcode-theme"));
  chrome.storage.local.get({ theme: "system" }).then(({ theme }) => {
    localStorage.setItem("mailcode-theme", theme);
    apply(theme);
  });
  // On a Mac, wording that names Windows things is swapped for the Mac's.
  if (/mac/i.test(navigator.userAgentData?.platform ?? navigator.platform ?? "")) {
    document.addEventListener("DOMContentLoaded", () => {
      for (const element of document.querySelectorAll("[data-mac]")) element.textContent = element.dataset.mac;
    });
  }
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local" || !changes.theme) return;
    localStorage.setItem("mailcode-theme", changes.theme.newValue);
    apply(changes.theme.newValue);
  });
})();
