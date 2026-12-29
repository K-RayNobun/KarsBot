const sharp = require('sharp');
const path = require('path');
const fs = require('fs');

/**
 * Optimizes an image: resizes to max 1200px width/height and converts to webp for max compression.
 * @param {string} inputPath 
 * @returns {Promise<string>} The path to the optimized image
 */
async function optimizeImage(inputPath) {
    const ext = path.extname(inputPath);
    const dir = path.dirname(inputPath);
    const name = path.basename(inputPath, ext);
    const outputPath = path.join(dir, `${name}_opt.webp`);

    try {
        await sharp(inputPath)
            .resize(1200, 1200, {
                fit: 'inside',
                withoutEnlargement: true
            })
            .webp({ quality: 80 })
            .toFile(outputPath);

        // Delete the original raw file to save space
        fs.unlink(inputPath, (err) => {
            if (err) console.warn("Could not delete original image after optimization:", err.message);
        });

        return outputPath;
    } catch (error) {
        console.error("❌ Optimization failed for", inputPath, error.message);
        return inputPath; // Fallback to original if fails
    }
}

module.exports = { optimizeImage };
