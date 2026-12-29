// src/services/calendar.js
const fs = require('fs');
const path = require('path');
const { format, parseISO, isValid } = require('date-fns');
const { fr } = require('date-fns/locale');

const FILE_PATH = path.join(__dirname, '../../data/appointments.json');

// Initialiser le fichier s'il n'existe pas
if (!fs.existsSync(FILE_PATH)) {
    fs.writeFileSync(FILE_PATH, JSON.stringify([]));
}

function getDayName(date) {
    return format(date, 'EEE', { locale: fr }).toUpperCase().substring(0, 3); // ex: SAM, LUN
}

// Génère la clé : SAM_14/04/2026_13:00_IDCLIENT
function generateSlotKey(dateStr, timeStr, clientId) {
    const date = parseISO(dateStr); // Attend format YYYY-MM-DD
    if (!isValid(date)) return null;

    const dayName = getDayName(date);
    const formattedDate = format(date, 'dd/MM/yyyy'); // 14/04/2026
    
    return `${dayName}_${formattedDate}_${timeStr}_${clientId}`;
}

// Vérifie si un créneau est libre
function isSlotAvailable(slotKey) {
    const appointments = JSON.parse(fs.readFileSync(FILE_PATH));
    return !appointments.includes(slotKey);
}

// Réserve un créneau (ajoute le tableau de clés)
function bookSlots(slotKeys) {
    const appointments = JSON.parse(fs.readFileSync(FILE_PATH));
    let addedCount = 0;
    
    slotKeys.forEach(key => {
        if (!appointments.includes(key)) {
            appointments.push(key);
            addedCount++;
        }
    });

    fs.writeFileSync(FILE_PATH, JSON.stringify(appointments, null, 2));
    return addedCount;
}

module.exports = { generateSlotKey, isSlotAvailable, bookSlots };