// Keep desktop safety comparisons on their original pixel grid even when the
// model sees a higher-resolution screenshot. Cache only the last two frames.
function comparisonReader(nativeImage) {
  const cache = new Map();
  return (frame) => {
    if (cache.has(frame)) {
      const image = cache.get(frame);
      cache.delete(frame);
      cache.set(frame, image);
      return image;
    }
    let image = nativeImage.createFromDataURL(frame);
    const { width, height } = image.getSize();
    const scale = Math.min(1, 1440 / Math.max(width, height));
    if (scale < 1)
      image = image.resize({
        width: Math.max(1, Math.round(width * scale)),
        height: Math.max(1, Math.round(height * scale)),
        quality: "good",
      });
    cache.set(frame, image);
    if (cache.size > 2) cache.delete(cache.keys().next().value);
    return image;
  };
}
module.exports = { comparisonReader };
