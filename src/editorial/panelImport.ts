/** Prefer file payloads: HTML and text clipboard content must remain normal text pastes. */
export function transferredFiles(data: DataTransfer): File[] {
  const files = Array.from(data.files ?? []);
  if (files.length) return files;
  return Array.from(data.items ?? []).filter((item) => item.kind === 'file')
    .map((item) => item.getAsFile()).filter((file): file is File => Boolean(file));
}
export async function validatePanelFile(file: File): Promise<void> {
  if (!['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(file.type)) {
    throw new Error('Choose a PNG, JPEG, WebP, or GIF image.');
  }
  if (!file.size || file.size > 32 * 1024 * 1024) throw new Error('Choose an image smaller than 32 MB.');
  const url = URL.createObjectURL(file);
  try {
    const image = new Image(); image.src = url; await image.decode();
  } catch { throw new Error('This file could not be read as an image.'); }
  finally { URL.revokeObjectURL(url); }
}
