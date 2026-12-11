const express = require("express");
const router = express.Router();
const User = require("../models/user");
const Group = require("../models/group");
const {
    resolveGroupFromKey,
    hashPassword,
    verifyPassword,
    signUserToken
} = require("../utils/auth");

// Cerca la chiave nei gruppi dinamici (MongoDB); se non c'è, ripiega su GROUP_KEYS del .env
const resolveGroup = async (key) => {
    const clean = String(key).trim();
    const dbGroup = await Group.findOne({ key: clean }).lean();
    return dbGroup ? dbGroup.name : resolveGroupFromKey(clean);
};

const formatUser = (user) => ({
    id: String(user._id),
    username: user.username,
    group: user.group,
    createdAt: user.createdAt
});

/**
 * @swagger
 * /api/users/register:
 *   post:
 *     summary: Registra un utente tramite la chiave di un gruppo (collection groups, con fallback su GROUP_KEYS del .env)
 *     security: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [username, password, registrationKey]
 *             properties:
 *               username:
 *                 type: string
 *               password:
 *                 type: string
 *               registrationKey:
 *                 type: string
 *     responses:
 *       201:
 *         description: Utente registrato e token di accesso generato
 */
router.post("/register", async (req, res) => {
    try {
        const { username, password } = req.body;
        const regKey = req.body.registrationKey || req.body.apiKey || req.body.key;

        if (!username || !password || !regKey) {
            return res.status(400).json({
                error: "I campi 'username', 'password' e 'registrationKey' sono obbligatori"
            });
        }

        const cleanUsername = String(username).trim();
        if (cleanUsername.length < 2) {
            return res.status(400).json({ error: "Username troppo corto (minimo 2 caratteri)" });
        }
        if (String(password).length < 4) {
            return res.status(400).json({ error: "Password troppo corta (minimo 4 caratteri)" });
        }

        const group = await resolveGroup(regKey);
        if (!group) {
            return res.status(403).json({ error: "Chiave di registrazione non valida" });
        }

        const existing = await User.findOne({ username: cleanUsername });
        if (existing) {
            return res.status(409).json({ error: "Username già esistente" });
        }

        const newUser = await User.create({
            username: cleanUsername,
            password: hashPassword(String(password)),
            group
        });

        const token = signUserToken(newUser);
        res.status(201).json({
            user: formatUser(newUser),
            token
        });
    } catch (err) {
        if (err.code === 11000) {
            return res.status(409).json({ error: "Username già esistente" });
        }
        console.error("Errore in /api/users/register:", err);
        res.status(500).json({ error: err.message });
    }
});

/**
 * @swagger
 * /api/users/login:
 *   post:
 *     summary: Autentica l'utente e restituisce il token per chiamare le API protette
 *     security: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [username, password]
 *             properties:
 *               username:
 *                 type: string
 *               password:
 *                 type: string
 *     responses:
 *       200:
 *         description: Login riuscito, restituisce user e token
 */
router.post("/login", async (req, res) => {
    try {
        const { username, password } = req.body;
        if (!username || !password) {
            return res.status(400).json({ error: "I campi 'username' e 'password' sono obbligatori" });
        }

        const user = await User.findOne({ username: String(username).trim() });
        if (!user || !verifyPassword(String(password), user.password)) {
            return res.status(401).json({ error: "Credenziali non valide" });
        }

        const token = signUserToken(user);
        res.json({
            user: formatUser(user),
            token
        });
    } catch (err) {
        console.error("Errore in /api/users/login:", err);
        res.status(500).json({ error: err.message });
    }
});

/**
 * @swagger
 * /api/users/me:
 *   get:
 *     summary: Restituisce i dati dell'utente attualmente loggato dal token
 *     responses:
 *       200:
 *         description: Profilo utente corrente
 */
router.get("/me", (req, res) => {
    res.json({ user: req.user });
});

/**
 * @swagger
 * /api/users:
 *   get:
 *     summary: Elenca gli utenti registrati (filtrabili per ?group=...)
 *     parameters:
 *       - in: query
 *         name: group
 *         schema:
 *           type: string
 *         required: false
 *     responses:
 *       200:
 *         description: Lista utenti raggruppati per gruppo
 */
router.get("/", async (req, res) => {
    try {
        const filter = {};
        if (req.query.group) {
            filter.group = String(req.query.group).trim();
        }
        const users = await User.find(filter).sort({ group: 1, username: 1 });
        res.json(users.map(formatUser));
    } catch (err) {
        console.error("Errore in GET /api/users:", err);
        res.status(500).json({ error: err.message });
    }
});

module.exports = router;