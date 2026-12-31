// Puts a prompt into Claude's message box, the same way a paste does. It never submits:
// pressing Enter stays with the person in front of the screen.
(({ text, prev, step, since }) => {
  if (location.origin !== "https://claude.ai") return "nobox";
  if (performance.timeOrigin < since) return "nobox"; // The old page, still on its way out.
  const editable = '[contenteditable="true"], textarea';
  const visible = (e) => e.getBoundingClientRect().width > 0;
  const pick = (q) => [...document.querySelectorAll(q)]
    .map((e) => (e.matches(editable) ? e : e.querySelector(editable))).filter((e) => e && visible(e)).pop();
  const box = pick('[data-testid="chat-input"]') || pick('.ProseMirror[contenteditable="true"]')
    || pick('[contenteditable="true"][role="textbox"]') || pick("textarea");
  if (!box) return "nobox";

  const plain = box.tagName === "TEXTAREA";
  const norm = (s) => (s || "").replace(/\s+/g, " ").trim();
  const now = norm(plain ? box.value : box.innerText);
  if (now === norm(text)) { box.focus(); return "same"; }
  const replace = now !== "" && now === norm(prev);

  if (step === 0) {
    // Select first; the page's editor needs a moment to notice the new selection.
    box.focus();
    if (plain) box.setSelectionRange(replace ? 0 : box.value.length, box.value.length);
    else {
      const range = document.createRange();
      range.selectNodeContents(box);
      if (!replace) range.collapse(false);
      const sel = getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
    }
    return "selected";
  }

  const kept = now !== "" && !replace;
  const insert = kept ? "\n\n" + text : text;
  let done = false;
  if (!plain) {
    const data = new DataTransfer();
    data.setData("text/plain", insert);
    done = !box.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  }
  if (!done) document.execCommand("insertText", false, insert);
  return kept ? "added" : "ok";
})
