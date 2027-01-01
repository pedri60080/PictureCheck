// Live camerabeeld. Een bestaande foto kiezen kan alleen als de feature flag CAMERA_REQUIRED uit staat.
import { h } from "./dom.js";
import { t } from "./i18n.js";

const MAX_SIDE = 1280;

// Verkleint een video- of fotobeeld en maakt er JPEG van.
function toJpeg(source, width, height) {
  const scale = Math.min(1, MAX_SIDE / Math.max(width, height));
  const canvas = h("canvas");
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  canvas.getContext("2d").drawImage(source, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.8));
}

export async function fileToJpeg(file) {
  const bitmap = await createImageBitmap(file).catch(() => { throw new Error(t("camera.unreadable")); });
  return toJpeg(bitmap, bitmap.width, bitmap.height);
}

// Met een al gekozen foto (testfase) begint dit meteen bij de controle.
export async function openCamera(word, send, chosen) {
  let stream, url, facing = "environment";
  const video = h("video", { autoplay: true, playsinline: true });
  video.muted = true;
  const preview = h("img", { alt: t("photo.yours"), hidden: true });
  const hint = h("p", {}, t("camera.hint", { word }));
  const bar = h("div", { class: "bar" });
  const root = h("div", { id: "camera" }, hint, video, preview, bar);

  const stop = () => stream?.getTracks().forEach((track) => track.stop());
  const close = () => { stop(); if (url) URL.revokeObjectURL(url); root.remove(); removeEventListener("hashchange", close); };

  async function start() {
    stop();
    preview.hidden = true;
    video.hidden = false;
    bar.replaceChildren(
      h("button", { class: "plain", onclick: close }, t("close")),
      h("button", { class: "shutter", "aria-label": t("camera.shoot"), onclick: shoot }),
      h("button", { class: "plain", onclick: () => { facing = facing === "environment" ? "user" : "environment"; start(); } }, t("camera.turn")),
    );
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: false, video: { facingMode: facing, width: { ideal: 1920 }, height: { ideal: 1440 } },
      });
      if (!root.isConnected) return stop();
      video.srcObject = stream;
      await video.play();
    } catch {
      hint.textContent = t("camera.denied");
    }
  }

  async function shoot() {
    if (!video.videoWidth) return;
    const blob = await toJpeg(video, video.videoWidth, video.videoHeight);
    stop();
    review(blob);
  }

  function review(blob) {
    if (url) URL.revokeObjectURL(url);
    url = URL.createObjectURL(blob);
    preview.src = url;
    preview.hidden = false;
    video.hidden = true;
    const sendButton = (label, hold) => h("button", { onclick: async () => {
      const buttons = [...bar.children];
      buttons.forEach((b) => (b.disabled = true));
      if (await send(blob, hold)) close(); else buttons.forEach((b) => (b.disabled = false));
    } }, label);
    bar.replaceChildren(chosen ? h("button", { class: "plain", onclick: close }, t("close")) : h("button", { class: "plain", onclick: start }, t("camera.again")),
      sendButton(t("camera.hold"), true), sendButton(t("camera.send"), false));
  }

  addEventListener("hashchange", close);
  document.body.append(root);
  if (chosen) review(chosen); else await start();
}
