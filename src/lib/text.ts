export function splitForSpeech(input: string): string[] {
  const clean = input
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/[*_`#>]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (!clean) return [];

  const pieces = clean.match(/[^.!?…]+(?:[.!?…]+|$)/g) ?? [clean];
  const chunks: string[] = [];

  for (const piece of pieces) {
    let remaining = piece.trim();
    if (!remaining) continue;

    while (remaining.length > 220) {
      const window = remaining.slice(0, 220);
      let cut = Math.max(
        window.lastIndexOf(', '),
        window.lastIndexOf('; '),
        window.lastIndexOf(': '),
        window.lastIndexOf(' – '),
        window.lastIndexOf(' - '),
      );
      if (cut < 70) cut = window.lastIndexOf(' ');
      if (cut < 40) cut = 219;

      chunks.push(remaining.slice(0, cut + 1).trim());
      remaining = remaining.slice(cut + 1).trim();
    }

    if (remaining) chunks.push(remaining);
  }

  return chunks
    .filter((chunk) => /[A-Za-zÀ-ÖØ-öø-ÿ0-9]/.test(chunk))
    .slice(0, 6);
}
