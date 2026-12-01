import { api, errorMessage } from "./api";

export class ImageError extends Error {}
const MAX_SIDE = 1600;
const MAX_BYTES = 600_000;

/** Shrinks a picture in the browser. Re-encoding also drops hidden data such as where it was taken. */
export async function prepareImage(file: File): Promise<Blob> {
  if (/hei[cf]/i.test(file.type) || /\.hei[cf]$/i.test(file.name))
    throw new ImageError("HEIC pictures don't open in every browser. Save it as JPEG first.");
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type))
    throw new ImageError("Use a JPEG, PNG or WebP picture.");
  if (file.size > 20_000_000) throw new ImageError("This picture is over 20 MB. Use a smaller one.");
  const url = URL.createObjectURL(file);
  try {
    const picture = new Image();
    picture.src = url;
    await picture.decode().catch(() => {
      throw new ImageError("This file couldn't be opened as a picture. Try another one.");
    });
    if (picture.naturalWidth < 200 || picture.naturalHeight < 120)
      throw new ImageError("This picture is too small. Use one at least 200 × 120 pixels.");
    let scale = Math.min(1, MAX_SIDE / Math.max(picture.naturalWidth, picture.naturalHeight));
    for (let quality = 0.85; ; quality -= 0.1) {
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(picture.naturalWidth * scale);
      canvas.height = Math.round(picture.naturalHeight * scale);
      const context = canvas.getContext("2d")!;
      context.fillStyle = "#fff";
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(picture, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/jpeg", quality));
      if (!blob) throw new ImageError("This picture couldn't be prepared. Try another one.");
      if (blob.size <= MAX_BYTES || quality < 0.5) return blob;
      scale *= 0.9;
    }
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function uploadImage(blob: Blob) {
  try {
    return (
      await api.post<{ image_id: string }>("/admin/announcement-images", blob, {
        headers: { "Content-Type": blob.type },
      })
    ).data.image_id;
  } catch (e) {
    throw new ImageError("The picture wasn't uploaded. " + errorMessage(e));
  }
}

export const imageUrl = (id: string) => `${api.defaults.baseURL}/announcement-images/${id}`;
