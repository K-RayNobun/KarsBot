const { z } = require('zod');

/**
 * Schema for a single car announcement line (after splitting by '|')
 */
const carLineSchema = z.object({
    time: z.string().trim(),
    type: z.enum(['VENTE', 'ACHAT']),
    phone: z.string().trim(),
    model: z.string().trim().min(2),
    year: z.string().trim(),
    price_text: z.string().trim(),
    city: z.string().trim(),
    characteristics: z.string().trim(),
    commission: z.string().trim(),
    sources: z.string().trim()
});

/**
 * Validates and transforms a raw "Pipe" string from the AI
 * Format: [14:30] | [VENTE] | +237... | TOYOTA... | 2012 | 4.5M | Yaoundé | [...] | COMM: 100k | [Sources: MSG_001]
 */
function validateCarLine(line) {
    try {
        const parts = line.split('|').map(p => p.trim());
        
        // Ensure we have exactly 10 parts
        if (parts.length < 10) {
            return { success: false, error: 'Incomplete line (missing pipes)' };
        }

        const data = {
            time: parts[0].replace(/[\[\]]/g, ''),
            type: parts[1].replace(/[\[\]]/g, ''),
            phone: parts[2],
            model: parts[3],
            year: parts[4],
            price_text: parts[5],
            city: parts[6],
            characteristics: parts[7],
            commission: parts[8],
            sources: parts[9]
        };

        const validated = carLineSchema.parse(data);
        return { success: true, data: validated };
    } catch (err) {
        return { success: false, error: err.errors ? err.errors : err.message };
    }
}

module.exports = { validateCarLine };
