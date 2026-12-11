const express = require("express");
const crypto = require("crypto");
const router = express.Router();
const Comment = require("../models/comment");
const User = require("../models/user");
const Group = require("../models/group");

// ----------------- MIDDLEWARE ADMIN -----------------
// Confronto a tempo costante tra la chiave ricevuta e process.env.ADMIN_KEY
const safeEqual = (a, b) => {
    const ha = crypto.createHash("sha256").update(String(a)).digest();
    const hb = crypto.createHash("sha256").update(String(b)).digest();
    return crypto.timingSafeEqual(ha, hb);
};

const requireAdmin = (req, res, next) => {
    const expected = process.env.ADMIN_KEY;
    if (!expected) {
        return res.status(503).json({ error: "ADMIN_KEY non configurata sul server" });
    }
    const provided = req.header("x-admin-key");
    if (!provided || !safeEqual(provided, expected)) {
        return res.status(401).json({ error: "Chiave admin non valida" });
    }
    next();
};

router.use(requireAdmin);

// ----------------- HELPERS -----------------
// Gruppi "storici" definiti in GROUP_KEYS (stesso formato di utils/auth.js)
const envGroups = () =>
    (process.env.GROUP_KEYS || "")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)
        .map((entry) => {
            const i = entry.indexOf(":");
            if (i === -1) return { name: entry, key: entry };
            const key = entry.slice(i + 1).trim();
            return { name: entry.slice(0, i).trim() || key, key };
        });

const slugify = (s) =>
    String(s)
        .toLowerCase()
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/[^a-z0-9]+/g, "_")
        .replace(/^_+|_+$/g, "")
        .slice(0, 20);

const generateKey = (name) =>
    `${slugify(name) || "gruppo"}_${crypto.randomBytes(4).toString("hex")}`;

/**
 * @swagger
 * /api/admin/login:
 *   post:
 *     summary: Verifica la chiave admin (header x-admin-key)
 *     security: []
 *     responses:
 *       200:
 *         description: Chiave valida
 *       401:
 *         description: Chiave non valida
 */
router.post("/login", (req, res) => {
    res.json({ ok: true });
});

/**
 * @swagger
 * /api/admin/dashboard:
 *   get:
 *     summary: Dati della dashboard admin (classificazioni, utenti, gruppi)
 *     security: []
 *     responses:
 *       200:
 *         description: Statistiche, utenti e gruppi
 */
router.get("/dashboard", async (req, res) => {
    try {
        const [agg, users, dbGroups, perGroup] = await Promise.all([
            Comment.aggregate([
                { $project: { "commenti.classifications.category": 1 } },
                { $unwind: "$commenti" },
                { $match: { "commenti.classifications.0": { $exists: true } } },
                {
                    $facet: {
                        byCategory: [
                            { $unwind: "$commenti.classifications" },
                            { $group: { _id: "$commenti.classifications.category", count: { $sum: 1 } } },
                            { $sort: { count: -1, _id: 1 } }
                        ],
                        classifiedComments: [{ $count: "n" }]
                    }
                }
            ]),
            User.find({}, "username group createdAt").sort({ createdAt: -1 }).lean(),
            Group.find().sort({ createdAt: 1 }).lean(),
            User.aggregate([{ $group: { _id: "$group", n: { $sum: 1 } } }])
        ]);

        const facet = agg[0] || { byCategory: [], classifiedComments: [] };
        const byCategory = facet.byCategory.map((c) => ({ category: c._id, count: c.count }));
        const totalClassifications = byCategory.reduce((acc, c) => acc + c.count, 0);
        const classifiedComments = facet.classifiedComments[0] ? facet.classifiedComments[0].n : 0;

        const usersPerGroup = new Map(perGroup.map((g) => [g._id, g.n]));

        const groups = dbGroups.map((g) => ({
            name: g.name,
            key: g.key,
            users: usersPerGroup.get(g.name) || 0,
            createdAt: g.createdAt,
            source: "db"
        }));
        // Aggiunge i gruppi del .env non ancora presenti nel DB (compatibilità)
        for (const eg of envGroups()) {
            if (!groups.some((g) => g.name === eg.name || g.key === eg.key)) {
                groups.push({
                    name: eg.name,
                    key: eg.key,
                    users: usersPerGroup.get(eg.name) || 0,
                    createdAt: null,
                    source: "env"
                });
            }
        }

        res.json({
            classifications: { total: totalClassifications, classifiedComments, byCategory },
            users: {
                total: users.length,
                list: users.map((u) => ({
                    id: String(u._id),
                    username: u.username,
                    group: u.group,
                    createdAt: u.createdAt
                }))
            },
            groups: { total: groups.length, list: groups }
        });
    } catch (err) {
        console.error("Errore in GET /api/admin/dashboard:", err);
        res.status(500).json({ error: err.message });
    }
});

/**
 * @swagger
 * /api/admin/groups:
 *   post:
 *     summary: Crea un nuovo gruppo (la chiave viene generata se omessa)
 *     security: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [name]
 *             properties:
 *               name:
 *                 type: string
 *               key:
 *                 type: string
 *     responses:
 *       201:
 *         description: Gruppo creato (name e key)
 */
router.post("/groups", async (req, res) => {
    try {
        const body = req.body || {};
        const name = String(body.name || "").trim();
        let key = String(body.key || "").trim();

        if (!name) return res.status(400).json({ error: "Il nome del gruppo è obbligatorio" });
        if (name.length > 60) return res.status(400).json({ error: "Nome gruppo troppo lungo (massimo 60 caratteri)" });
        if (key && key.length < 4) return res.status(400).json({ error: "Chiave troppo corta (minimo 4 caratteri)" });
        if (!key) key = generateKey(name);

        const env = envGroups();
        const nameTaken =
            env.some((g) => g.name.toLowerCase() === name.toLowerCase()) ||
            (await Group.findOne({ name }).collation({ locale: "en", strength: 2 }).lean());
        if (nameTaken) return res.status(409).json({ error: "Esiste già un gruppo con questo nome" });

        const keyTaken = env.some((g) => g.key === key) || (await Group.exists({ key }));
        if (keyTaken) return res.status(409).json({ error: "Questa chiave è già in uso" });

        const group = await Group.create({ name, key });
        res.status(201).json({ name: group.name, key: group.key, createdAt: group.createdAt });
    } catch (err) {
        if (err.code === 11000) {
            return res.status(409).json({ error: "Nome o chiave già esistenti" });
        }
        console.error("Errore in POST /api/admin/groups:", err);
        res.status(500).json({ error: err.message });
    }
});

module.exports = router;