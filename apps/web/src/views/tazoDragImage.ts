export function setTazoDragImage(transfer: DataTransfer, face: HTMLElement) {
  const size = face.offsetWidth;
  if (!size) return;
  const canvas = document.createElement('canvas');
  const inset = 5, center = size / 2 + inset, radius = size / 2;
  canvas.width = canvas.height = size + inset * 2;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    transfer.setDragImage(face, radius, radius);
    return;
  }

  const color = getComputedStyle(face).getPropertyValue('--rc').trim() || '#bda9f4';
  const image = face.querySelector('img');
  ctx.save();
  ctx.translate(center, center - 2);
  ctx.scale(1, .94);
  ctx.fillStyle = '#42334f';
  ctx.beginPath();
  ctx.arc(0, 4, radius, 0, Math.PI * 2);
  ctx.fill();
  const rim = ctx.createLinearGradient(0, -radius, 0, radius);
  rim.addColorStop(0, '#f7f1fc');
  rim.addColorStop(.35, color);
  rim.addColorStop(1, color);
  ctx.fillStyle = rim;
  ctx.beginPath();
  ctx.arc(0, 0, radius, 0, Math.PI * 2);
  ctx.fill();
  const faceRadius = radius - 3;
  ctx.beginPath();
  ctx.arc(0, 0, faceRadius, 0, Math.PI * 2);
  ctx.clip();
  ctx.fillStyle = '#252038';
  ctx.fillRect(-faceRadius, -faceRadius, faceRadius * 2, faceRadius * 2);
  if (image?.complete && image.naturalWidth && image.naturalHeight) {
    const side = Math.min(image.naturalWidth, image.naturalHeight);
    ctx.drawImage(image, (image.naturalWidth - side) / 2, (image.naturalHeight - side) * .15,
      side, side, -faceRadius, -faceRadius, faceRadius * 2, faceRadius * 2);
  }
  ctx.restore();

  canvas.style.cssText = 'position:fixed;left:-200px;top:0;pointer-events:none';
  document.body.append(canvas);
  transfer.setDragImage(canvas, center, center);
  requestAnimationFrame(() => canvas.remove());
}
