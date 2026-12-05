import { MAX_AVATAR_DATA_URL_LENGTH } from './validation';

const AVATAR_SIZE = 256;
const MAX_SOURCE_BYTES = 8 * 1024 * 1024;
const ALLOWED_IMAGE_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
]);

async function loadImageFromFile(file: File): Promise<HTMLImageElement> {
  if (!ALLOWED_IMAGE_MIME_TYPES.has(file.type.toLowerCase())) {
    throw new Error('Please choose a PNG, JPG, WebP, or GIF image file.');
  }
  if (file.size > MAX_SOURCE_BYTES) {
    throw new Error('Image file must be under 8 MB.');
  }

  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Could not read selected image.'));
      }
    };
    reader.onerror = () => reject(new Error('Could not read selected image.'));
    reader.readAsDataURL(file);
  });

  return new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('Could not decode selected image.'));
    image.src = dataUrl;
  });
}

export async function compressAvatarFile(file: File): Promise<string> {
  const img = await loadImageFromFile(file);

  const canvas = document.createElement('canvas');
  canvas.width = AVATAR_SIZE;
  canvas.height = AVATAR_SIZE;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Image processing is unavailable in this browser.');
  }

  const minSide = Math.min(img.width, img.height);
  const sx = Math.max(0, Math.floor((img.width - minSide) / 2));
  const sy = Math.max(0, Math.floor((img.height - minSide) / 2));

  ctx.clearRect(0, 0, AVATAR_SIZE, AVATAR_SIZE);
  ctx.drawImage(img, sx, sy, minSide, minSide, 0, 0, AVATAR_SIZE, AVATAR_SIZE);

  for (const quality of [0.82, 0.7, 0.55]) {
    const encoded = canvas.toDataURL('image/jpeg', quality);
    if (encoded.length <= MAX_AVATAR_DATA_URL_LENGTH) {
      return encoded;
    }
  }
  throw new Error('Image is too large even after compression.');
}

export async function compressQrCodeFile(file: File): Promise<string> {
  const img = await loadImageFromFile(file);

  const maxDims = [512, 384, 288];
  for (const maxDim of maxDims) {
    let w = img.width;
    let h = img.height;
    if (w > maxDim || h > maxDim) {
      if (w > h) {
        h = Math.max(1, Math.round((h * maxDim) / w));
        w = maxDim;
      } else {
        w = Math.max(1, Math.round((w * maxDim) / h));
        h = maxDim;
      }
    }

    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Image processing is unavailable.');
    }
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(img, 0, 0, w, h);

    const png = canvas.toDataURL('image/png');
    if (png.length <= MAX_AVATAR_DATA_URL_LENGTH) {
      return png;
    }
  }

  const fallbackCanvas = document.createElement('canvas');
  fallbackCanvas.width = 400;
  fallbackCanvas.height = Math.max(1, Math.round((img.height * 400) / Math.max(1, img.width)));
  const fallbackCtx = fallbackCanvas.getContext('2d');
  if (!fallbackCtx) {
    throw new Error('Image processing is unavailable.');
  }
  fallbackCtx.fillStyle = '#ffffff';
  fallbackCtx.fillRect(0, 0, fallbackCanvas.width, fallbackCanvas.height);
  fallbackCtx.drawImage(img, 0, 0, fallbackCanvas.width, fallbackCanvas.height);

  for (const quality of [0.88, 0.72]) {
    const encoded = fallbackCanvas.toDataURL('image/jpeg', quality);
    if (encoded.length <= MAX_AVATAR_DATA_URL_LENGTH) {
      return encoded;
    }
  }
  throw new Error('QR code image exceeds the maximum supported upload size.');
}

const MAX_RECEIPT_DATA_URL_LENGTH = 2_400_000;

function encodeReceiptSource(
  source: HTMLImageElement | HTMLCanvasElement,
  srcWidth: number,
  srcHeight: number
): string {
  const maxDims = [1400, 1100, 840];
  for (const maxDim of maxDims) {
    let w = srcWidth;
    let h = srcHeight;
    if (w > maxDim || h > maxDim) {
      if (w >= h) {
        h = Math.max(1, Math.round((h * maxDim) / w));
        w = maxDim;
      } else {
        w = Math.max(1, Math.round((w * maxDim) / h));
        h = maxDim;
      }
    }

    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Image processing is unavailable in this browser.');
    }
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(source, 0, 0, w, h);

    for (const quality of [0.84, 0.72]) {
      const encoded = canvas.toDataURL('image/jpeg', quality);
      if (encoded.length <= MAX_RECEIPT_DATA_URL_LENGTH) {
        return encoded;
      }
    }
  }
  throw new Error('Receipt photo is too large to process. Please try a closer photo.');
}

const MAX_RECEIPT_ATTACHMENT_DATA_URL_LENGTH = 1_000_000;

function encodeReceiptAttachmentSource(
  source: HTMLImageElement | HTMLCanvasElement,
  srcWidth: number,
  srcHeight: number
): string {
  const maxDims = [1200, 960, 720, 540];
  for (const maxDim of maxDims) {
    let w = srcWidth;
    let h = srcHeight;
    if (w > maxDim || h > maxDim) {
      if (w >= h) {
        h = Math.max(1, Math.round((h * maxDim) / w));
        w = maxDim;
      } else {
        w = Math.max(1, Math.round((w * maxDim) / h));
        h = maxDim;
      }
    }

    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Image processing is unavailable in this browser.');
    }
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(source, 0, 0, w, h);

    for (const quality of [0.82, 0.7, 0.58]) {
      const encoded = canvas.toDataURL('image/jpeg', quality);
      if (encoded.length <= MAX_RECEIPT_ATTACHMENT_DATA_URL_LENGTH) {
        return encoded;
      }
    }
  }
  throw new Error('Receipt photo is too large to attach. Please try a smaller image.');
}

export async function compressReceiptFile(file: File): Promise<string> {
  const img = await loadImageFromFile(file);
  return encodeReceiptSource(img, img.width, img.height);
}

export function compressReceiptCanvas(canvas: HTMLCanvasElement): string {
  return encodeReceiptSource(canvas, canvas.width, canvas.height);
}

export async function compressReceiptAttachmentFile(file: File): Promise<string> {
  const img = await loadImageFromFile(file);
  return encodeReceiptAttachmentSource(img, img.width, img.height);
}

export function compressReceiptAttachmentCanvas(canvas: HTMLCanvasElement): string {
  return encodeReceiptAttachmentSource(canvas, canvas.width, canvas.height);
}

const MAX_COVER_IMAGE_DATA_URL_LENGTH = 440_000;

export async function compressCoverImageFile(file: File): Promise<string> {
  const img = await loadImageFromFile(file);

  const targetSizes: Array<[number, number]> = [
    [960, 540],
    [768, 432],
    [640, 360],
  ];

  const targetAspect = 16 / 9;
  const srcAspect = img.width / Math.max(1, img.height);
  let sx = 0;
  let sy = 0;
  let sw = img.width;
  let sh = img.height;

  if (srcAspect > targetAspect) {
    sw = Math.round(img.height * targetAspect);
    sx = Math.max(0, Math.floor((img.width - sw) / 2));
  } else if (srcAspect < targetAspect) {
    sh = Math.round(img.width / targetAspect);
    sy = Math.max(0, Math.floor((img.height - sh) / 2));
  }

  for (const [w, h] of targetSizes) {
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Image processing is unavailable in this browser.');
    }
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, sx, sy, sw, sh, 0, 0, w, h);

    for (const quality of [0.82, 0.72, 0.6]) {
      const encoded = canvas.toDataURL('image/jpeg', quality);
      if (encoded.length <= MAX_COVER_IMAGE_DATA_URL_LENGTH) {
        return encoded;
      }
    }
  }
  throw new Error('Cover photo is too large even after compression. Please pick a smaller image.');
}

