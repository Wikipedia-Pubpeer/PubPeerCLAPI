const crypto = require("crypto");

const TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 giorni

// Legge le 5 chiavi da GROUP_KEYS (supporta "nome_gruppo:chiave" oppure solo "chiave")
const resolveGroupFromKey = (inputKey) => {
    if (!inputKey || !process.env.GROUP_KEYS) return null;
    const cleanInput = String(inputKey).trim();

    const entries = process.env.GROUP_KEYS.split(",")
        .map((item) => item.trim())
        .filter(Boolean);

    for (const entry of entries) {
        if (entry.includes(":")) {
            const [groupName, ...keyParts] = entry.split(":");
            const keyValue = keyParts.join(":").trim();
            if (keyValue === cleanInput) {
                return groupName.trim() || keyValue;
            }
        } else if (entry === cleanInput) {
            return entry;
        }
    }
    return null;
};

// Hash password con salt casuale
const hashPassword = (password) => {
    const salt = crypto.randomBytes(16).toString("hex");
    const hash = crypto.scryptSync(password, salt, 64).toString("hex");
    return `${salt}:${hash}`;
};

const verifyPassword = (password, storedHash) => {
    const [salt, key] = String(storedHash).split(":");
    if (!salt || !key) return false;
    const keyBuffer = Buffer.from(key, "hex");
    const derivedKey = crypto.scryptSync(password, salt, 64);
    if (keyBuffer.length !== derivedKey.length) return false;
    return crypto.timingSafeEqual(keyBuffer, derivedKey);
};

// Genera un token firmato con process.env.API_KEY
const signUserToken = (user) => {
    const secret = process.env.API_KEY;
    if (!secret) throw new Error("API_KEY non configurata nel file .env");

    const payload = {
        id: String(user._id),
        username: user.username,
        group: user.group,
        exp: Date.now() + TOKEN_TTL_MS
    };

    const encodedPayload = Buffer.from(JSON.stringify(payload)).toString("base64url");
    const signature = crypto
        .createHmac("sha256", secret)
        .update(encodedPayload)
        .digest("base64url");

    return `${encodedPayload}.${signature}`;
};

// Verifica firma e scadenza del token ricevuto dal frontend
const verifyUserToken = (token) => {
    const secret = process.env.API_KEY;
    if (!secret || !token || typeof token !== "string") return null;

    const parts = token.trim().split(".");
    if (parts.length !== 2) return null;

    const [encodedPayload, signature] = parts;
    const expectedSig = crypto
        .createHmac("sha256", secret)
        .update(encodedPayload)
        .digest("base64url");

    const sigBuf = Buffer.from(signature);
    const expectedBuf = Buffer.from(expectedSig);
    if (sigBuf.length !== expectedBuf.length) return null;
    if (!crypto.timingSafeEqual(sigBuf, expectedBuf)) return null;

    try {
        const payload = JSON.parse(Buffer.from(encodedPayload, "base64url").toString("utf8"));
        if (!payload.exp || Date.now() > payload.exp) return null;
        return payload; // { id, username, group, exp }
    } catch {
        return null;
    }
};

module.exports = {
    resolveGroupFromKey,
    hashPassword,
    verifyPassword,
    signUserToken,
    verifyUserToken
};