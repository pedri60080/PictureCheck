// Live camerabeeld. Een bestaande foto kiezen kan alleen als de feature flag CAMERA_REQUIRED uit staat.
import { h } from "./dom.js";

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
  const bitmap = await createImageBitmap(file).catch(() => { throw new Error("Dit bestand is geen leesbare foto."); });
  return toJpeg(bitmap, bitmap.width, bitmap.height);
}

export async function openCamera(word, send) {
  let stream, blob, url, facing = "environment";
  const video = h("video", { autoplay: true, playsinline: true });
  video.muted = true;
  const preview = h("img", { alt: "Jouw foto", hidden: true });
  const hint = h("p", {}, `"${word}" + je pink in beeld!`);
  const bar = h("div", { class: "bar" });
  const root = h("div", { id: "camera" }, hint, video, preview, bar);

  const stop = () => stream?.getTracks().forEach((t) => t.stop());
  const close = () => { stop(); if (url) URL.revokeObjectURL(url); root.remove(); removeEventListener("hashchange", close); };

  async function start() {
    stop();
    preview.hidden = true;
    video.hidden = false;
    bar.replaceChildren(
      h("button", { class: "plain", onclick: close }, "Sluiten"),
      h("button", { class: "shutter", "aria-label": "Maak foto", onclick: shoot }),
      h("button", { class: "plain", onclick: () => { facing = facing === "environment" ? "user" : "environment"; start(); } }, "Draai"),
    );
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: false, video: { facingMode: facing, width: { ideal: 1920 }, height: { ideal: 1440 } },
      });
      if (!root.isConnected) return stop();
      video.srcObject = stream;
      await video.play();
    } catch {
      hint.textContent = "Geen toegang tot de camera. Geef toestemming in je browserinstellingen.";
    }
  }

  async function shoot() {
    if (!video.videoWidth) return;
    blob = await toJpeg(video, video.videoWidth, video.videoHeight);
    stop();
    url = URL.createObjectURL(blob);
    preview.src = url;
    preview.hidden = false;
    video.hidden = true;
    const submit = h("button", { onclick: async () => {
      submit.disabled = true;
      if (await send(blob)) close(); else submit.disabled = false;
    } }, "Insturen");
    bar.replaceChildren(h("button", { class: "plain", onclick: start }, "Opnieuw"), submit);
  }

  addEventListener("hashchange", close);
  document.body.append(root);
  await start();
}
