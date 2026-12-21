// Runs in the tab's isolated world. Only use page images, never a screenshot
// (which could contain private overlays) or URLs parsed from Markdown.
async function collectImages(url: string) {
  if (!url || location.href !== url) return null;
  const root = document.querySelector('main, [role="main"]') ?? document.body;
  const seen = new Set<string>();
  const images = [...root.querySelectorAll('img')].filter(img => {
    const src = img.currentSrc || img.src;
    if (!src || seen.has(src) || img.closest('nav, footer, aside, [role="navigation"], [aria-hidden="true"]')) return false;
    if (!img.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false;
    // Broken images shrink to the alt text. Count the declared illustration
    // as missing instead of reporting a complete copy.
    const box = img.getBoundingClientRect();
    const width = img.naturalWidth ? box.width : Number(img.getAttribute('width')) || box.width;
    const height = img.naturalHeight ? box.height : Number(img.getAttribute('height')) || box.height;
    if (width < 96 || height < 72 || (img.closest('a') && width > height * 4)) return false;
    seen.add(src);
    return true;
  });

  // Bound decode work on galleries. Let the browser load its own lazy images.
  const selected = images.slice(0, 12);
  const lazy = selected.filter(img => !img.complete && img.loading === 'lazy');
  try {
    lazy.forEach(img => { img.loading = 'eager'; });
    await Promise.race([
      Promise.allSettled(selected.map(img => img.decode())),
      new Promise(resolve => setTimeout(resolve, 3000)),
    ]);
  } finally {
    lazy.forEach(img => { img.loading = 'lazy'; });
  }

  // One tainted image must not taint the entire sheet.
  const probe = document.createElement('canvas');
  probe.width = probe.height = 1;
  const test = probe.getContext('2d', { willReadFrequently: true })!;
  const readable = selected.filter(img => {
    if (!img.naturalWidth || !img.naturalHeight || !img.isConnected) return false;
    try {
      test.drawImage(img, 0, 0, 1, 1);
      test.getImageData(0, 0, 1, 1);
      return true;
    } catch {
      probe.width = 1;
      return false;
    }
  });
  const total = images.length;
  if (!readable.length) return { png: '', count: 0, total };

  // Windows takes one bitmap per clipboard item. Stack in document order,
  // keep diagrams at native resolution when possible, and bound canvas memory.
  const sizes = readable.map(img => {
    const scale = Math.min(1, 1600 / img.naturalWidth, 2000 / img.naturalHeight);
    return { img, w: img.naturalWidth * scale, h: img.naturalHeight * scale };
  });
  const height = sizes.reduce((n, item) => n + item.h + 12, -12);
  const scale = Math.min(1, 5000 / height);
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(Math.max(...sizes.map(s => s.w)) * scale);
  canvas.height = Math.ceil(height * scale);
  const pen = canvas.getContext('2d')!;
  pen.fillStyle = 'white';
  pen.fillRect(0, 0, canvas.width, canvas.height);
  let y = 0;
  for (const { img, w, h } of sizes) {
    pen.drawImage(img, (canvas.width - w * scale) / 2, y, w * scale, h * scale);
    y += (h + 12) * scale;
  }
  return { png: canvas.toDataURL(), count: readable.length, total };
}

export async function copyWithImages(tabId: number, url: string, markdown: string) {
  const [frame] = await browser.scripting.executeScript({
    target: { tabId }, func: collectImages, args: [url],
  });
  const sheet = frame?.result;
  if (!sheet?.png) return sheet;
  const pre = document.createElement('pre');
  pre.textContent = markdown;
  const img = document.createElement('img');
  img.src = sheet.png;
  await navigator.clipboard.write([new ClipboardItem({
    'text/plain': new Blob([markdown], { type: 'text/plain' }),
    'text/html': new Blob([pre.outerHTML, img.outerHTML], { type: 'text/html' }),
    'image/png': await (await fetch(sheet.png)).blob(),
  })]);
  return sheet;
}
