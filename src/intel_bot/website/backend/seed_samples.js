const fs = require('fs');
const path = require('path');
const { pool } = require('../../shared/database/main_db');

const srcDir = path.join(process.cwd(), 'frontend/public/images');
const destDir = path.join(process.cwd(), 'data/media');

console.log('📂 Source:', srcDir);
console.log('📂 Destination:', destDir);

if (!fs.existsSync(destDir)) {
    console.log('📁 Creating media directory...');
    fs.mkdirSync(destDir, { recursive: true });
}

const sampleCars = [
    {
        type: 'VENTE',
        model: 'Toyota RAV4 2018 Platinum',
        year: '2018',
        price: 12500000,
        price_text: '12.5M FCFA',
        city: 'Douala',
        characteristics: 'Occasion Europe, Essence, Automatique, Caméra de recul, Intérieur cuir.',
        image: 'Voiture_01.jpg'
    },
    {
        type: 'VENTE',
        model: 'Mercedes-Benz C300 Sport',
        year: '2015',
        price: 9500000,
        price_text: '9.5M FCFA',
        city: 'Yaoundé',
        characteristics: 'Premier Choix, Essence, Automatique, Toit ouvrant, Jantes Alu.',
        image: 'Voiture_02.jpg'
    },
    {
        type: 'VENTE',
        model: 'Ford Ranger Wildtrak 4x4',
        year: '2020',
        price: 25000000,
        price_text: '25.0M FCFA',
        city: 'Douala',
        characteristics: 'Occasion Cameroun, Diesel, Manuel, 4x4 robuste, Écran tactile.',
        image: 'Voiture_03.jpg'
    }
];

async function seed() {
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        
        for (const car of sampleCars) {
            const srcPath = path.join(srcDir, car.image);
            const destPath = path.join(destDir, car.image);
            
            if (fs.existsSync(srcPath)) {
                fs.copyFileSync(srcPath, destPath);
                console.log(`📸 Copied ${car.image}`);
            } else {
                console.warn(`⚠️ Warning: ${car.image} not found in ${srcPath}`);
                continue;
            }
            
            const mediaResult = await client.query(
                `INSERT INTO media_assets (file_path, file_type, sender, group_id, timestamp, whatsapp_msg_id)
                 VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
                [destPath, 'image', 'seed', 'seed', Date.now(), 'seed']
            );
            const mediaId = mediaResult.rows[0].id;
            
            await client.query(
                `INSERT INTO cars (user_id, type, model, year, price, price_text, city, characteristics, condition, sender_jid)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
                [1, car.type, car.model, car.year, car.price, car.price_text, car.city, car.characteristics, 'O.C', 'MANUAL_ENTRY']
            );
            
            console.log(`🚗 Seeded ${car.model}`);
        }
        
        await client.query('COMMIT');
        console.log("✅ Successfully seeded sample cars with images.");
    } catch (err) {
        await client.query('ROLLBACK');
        console.error("❌ Seed failed:", err);
    } finally {
        client.release();
    }
}

seed();
