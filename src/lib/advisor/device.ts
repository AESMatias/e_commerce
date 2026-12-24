"use client";

/** Traits of the machine rather than of the connection, so changing IP does not change them. */
function traits(): string {
  const canvas = document.createElement("canvas");
  canvas.width = 220;
  canvas.height = 40;
  const pen = canvas.getContext("2d");
  if (pen) {
    pen.font = "17px Arial";
    pen.fillStyle = "#2f6bff";
    pen.fillRect(90, 4, 60, 22);
    pen.fillStyle = "rgb(200 80 20 / 70%)";
    pen.fillText("Wholeheartedly \u{1F30E} 0123", 3, 26);
  }

  const gl = document.createElement("canvas").getContext("webgl");
  const info = gl?.getExtension("WEBGL_debug_renderer_info");

  return JSON.stringify([
    canvas.toDataURL(),
    gl && info ? [gl.getParameter(info.UNMASKED_VENDOR_WEBGL), gl.getParameter(info.UNMASKED_RENDERER_WEBGL)] : null,
    [screen.width, screen.height].sort((a, b) => a - b),
    screen.colorDepth,
    navigator.hardwareConcurrency,
    navigator.maxTouchPoints,
    navigator.platform,
    Intl.DateTimeFormat().resolvedOptions().timeZone,
  ]);
}

let header: Promise<string> | undefined;

/** "<sha-256>.<utc offset in minutes>", or empty if the browser refuses. */
export function deviceHeader(): Promise<string> {
  header ??= crypto.subtle
    .digest("SHA-256", new TextEncoder().encode(traits()))
    .then((hash) => {
      const hex = Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, "0")).join("");
      return `${hex}.${-new Date().getTimezoneOffset()}`;
    })
    .catch(() => "");
  return header;
}
