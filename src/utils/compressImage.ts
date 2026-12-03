const MAX_DIMENSION = 1200;
const JPEG_QUALITY = 0.82;
const MAX_FILE_BYTES = 15 * 1024 * 1024;
// The API accepts 4 MB of image data per product. Eight photos must fit.
const MAX_DATA_URL_LENGTH = 450 * 1024;
const QUALITY_STEPS = [JPEG_QUALITY, 0.7, 0.55, 0.4];

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () =>
      typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('Lecture impossible'));
    reader.onerror = () => reject(new Error('Lecture impossible'));
    reader.readAsDataURL(file);
  });
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('Image illisible'));
    image.src = url;
  });
}

/**
 * Downscales and re-encodes a product photo. Photos are stored in the
 * database, so a raw 5 MB camera file would break the 10 MB request limit
 * and slow down every page load.
 */
export async function compressImage(file: File): Promise<string> {
  if (!file.type.startsWith('image/')) throw new Error('Format non supporté');
  if (file.size > MAX_FILE_BYTES) throw new Error('Image trop volumineuse (max 15 Mo)');
  // SVGs are small and must keep their vector nature.
  if (file.type === 'image/svg+xml') return readAsDataUrl(file);

  const objectUrl = URL.createObjectURL(file);
  try {
    const image = await loadImage(objectUrl);
    const scale = Math.min(1, MAX_DIMENSION / Math.max(image.width, image.height));
    const width = Math.max(1, Math.round(image.width * scale));
    const height = Math.max(1, Math.round(image.height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) throw new Error("Impossible de préparer l'image");

    context.fillStyle = '#FFFFFF';
    context.fillRect(0, 0, width, height);
    context.drawImage(image, 0, 0, width, height);

    // Very detailed photos stay large at the default quality: step down until
    // the result fits the per-product budget.
    let dataUrl = '';
    for (const quality of QUALITY_STEPS) {
      dataUrl = canvas.toDataURL('image/jpeg', quality);
      if (dataUrl.length <= MAX_DATA_URL_LENGTH) break;
    }
    return dataUrl;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
