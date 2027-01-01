// Een foto groot bekijken: knijpen of scrollen om te zoomen, slepen om te schuiven, dubbeltik om te wisselen.
// Terug kan met de knop onderaan, een tik op de foto en het terugveegje van de telefoon.
import { h } from "./dom.js";
import { t } from "./i18n.js";

const MAX_ZOOM = 6;
const DOUBLE_TAP = 300;

export function openViewer(src, caption) {
  let zoom = 1, x = 0, y = 0, lastTap = 0, moved = 0, tap, listed = true;
  const fingers = new Map();
  const img = h("img", { src, alt: caption, draggable: "false" });
  const stage = h("div", { class: "stage" }, img);

  // De foto blijft altijd in beeld; x en y zijn de verschuiving vanaf het midden.
  function show() {
    const limit = (size, space) => Math.max(0, (size * zoom - space) / 2);
    const maxX = limit(img.clientWidth, stage.clientWidth), maxY = limit(img.clientHeight, stage.clientHeight);
    x = Math.min(maxX, Math.max(-maxX, x));
    y = Math.min(maxY, Math.max(-maxY, y));
    img.style.transform = `translate(${x}px, ${y}px) scale(${zoom})`;
  }
  // Zoomt zo dat het punt onder de vinger of muis op zijn plek blijft.
  function zoomTo(wanted, px = 0, py = 0) {
    const next = Math.min(MAX_ZOOM, Math.max(1, wanted));
    x = px - (px - x) * next / zoom;
    y = py - (py - y) * next / zoom;
    zoom = next;
    show();
  }
  const fromCenter = (e) => {
    const box = stage.getBoundingClientRect();
    return [e.clientX - box.left - box.width / 2, e.clientY - box.top - box.height / 2];
  };
  const grip = () => {
    const [a, b = a] = [...fingers.values()];
    return { x: (a[0] + b[0]) / 2, y: (a[1] + b[1]) / 2, span: Math.hypot(a[0] - b[0], a[1] - b[1]) };
  };

  stage.addEventListener("pointerdown", (e) => {
    stage.setPointerCapture(e.pointerId);
    if (!fingers.size) moved = 0;
    else moved = Infinity; // met twee vingers is het geen tik
    fingers.set(e.pointerId, fromCenter(e));
  });
  stage.addEventListener("pointermove", (e) => {
    if (!fingers.has(e.pointerId)) return;
    const before = grip();
    fingers.set(e.pointerId, fromCenter(e));
    const after = grip();
    moved += Math.hypot(after.x - before.x, after.y - before.y);
    x += after.x - before.x;
    y += after.y - before.y;
    zoomTo(before.span ? zoom * after.span / before.span : zoom, after.x, after.y);
  });
  const release = (e) => {
    if (!fingers.delete(e.pointerId) || fingers.size || e.type !== "pointerup" || moved > 10) return;
    clearTimeout(tap);
    const double = e.timeStamp - lastTap < DOUBLE_TAP;
    lastTap = double ? 0 : e.timeStamp;
    if (double) zoomTo(zoom > 1 ? 1 : 2.5, ...fromCenter(e));
    else if (zoom === 1) tap = setTimeout(close, DOUBLE_TAP); // een losse tik sluit, tenzij er een tweede volgt
  };
  stage.addEventListener("pointerup", release);
  stage.addEventListener("pointercancel", release);
  stage.addEventListener("wheel", (e) => {
    e.preventDefault();
    zoomTo(zoom * Math.exp(-e.deltaY / 400), ...fromCenter(e));
  }, { passive: false });

  // Ruimt meteen op en wacht niet op het close-event, dat later kan komen. Escape loopt wel via dat event.
  const close = () => {
    if (!dialog.isConnected) return;
    clearTimeout(tap);
    removeEventListener("popstate", left);
    removeEventListener("resize", show);
    dialog.close();
    dialog.remove();
    if (listed) history.back();
  };
  const left = () => { listed = false; close(); }; // de stap in de geschiedenis is al weg
  const dialog = h("dialog", { class: "viewer", "aria-label": caption, onclose: close }, h("strong", { class: "viewer-title" }, caption), stage, h("div", { class: "viewer-bar" },
    h("button", { class: "viewer-back", onclick: close }, `← ${t("viewer.back")}`), h("button", { "aria-label": t("viewer.out"), onclick: () => zoomTo(zoom / 1.5) }, "−"),
    h("button", { "aria-label": t("viewer.in"), onclick: () => zoomTo(zoom * 1.5) }, "+")));
  history.pushState(null, "");
  addEventListener("popstate", left);
  addEventListener("resize", show);
  document.body.append(dialog);
  dialog.showModal();
}
