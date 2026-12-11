const express = require("express");
const router = express.Router();
const mongoose = require("mongoose");
const Comment = require("../models/comment");
const Category = require("../models/category");

const defaultCategories = [
    "methodological concerns",
    "figure anomalies",
    "clarification",
    "data validity",
    "ethical issues",
    "external link",
    "retraction notice",
];

// --- HELPER FUNCTIONS ---
const parseTimestamp = (ts) => {
    if (!ts) return Number.MAX_SAFE_INTEGER;
    const isoLike = String(ts).trim().replace(" ", "T");
    const parsed = Date.parse(isoLike.endsWith("Z") ? isoLike : `${isoLike}Z`);
    return Number.isNaN(parsed) ? Number.MAX_SAFE_INTEGER : parsed;
};

const countClassifications = (thread) => {
    if (!Array.isArray(thread.commenti)) return 0;
    return thread.commenti.reduce(
        (acc, c) => acc + (Array.isArray(c.classifications) ? c.classifications.length : 0),
        0
    );
};

const formatThread = (doc) => {
    if (!doc) return null;

    const rawComments = Array.isArray(doc.commenti) ? doc.commenti : [];

    // Conserva comment_index (posizione reale nell'array MongoDB) prima dell'ordinamento
    const formattedComments = rawComments
        .map((c, idx) => ({
            comment_id: c._id ? String(c._id) : `${doc.doi}::${idx}`,
            comment_index: idx,
            doi: c.doi || doc.doi,
            html: c.html || "",
            comment_timestamp: c["comment timestamp"] || "",
            anon_user: c.anon_user || "",
            is_from_author: Boolean(c.is_from_author),
            classifications: c.classifications || []
        }))
        .sort((a, b) => parseTimestamp(a.comment_timestamp) - parseTimestamp(b.comment_timestamp));
    return {
        id: doc._id ? String(doc._id) : undefined,
        doi: doc.doi,
        title: doc.title || null,
        authors: doc.authors || [],
        journal: doc.journal || null,
        year: doc.year || null,
        publisher: doc.publisher || null,
        abstract: doc.abstract || null,
        url: doc.url || null,
        num_commenti: formattedComments.length,
        commenti: formattedComments
    };
};

const registerCustomCategory = async (cleanCategory, user) => {
    if (!defaultCategories.includes(cleanCategory)) {
        await Category.updateOne(
            { name: cleanCategory },
            { $setOnInsert: { name: cleanCategory, createdBy: user, createdAt: new Date() } },
            { upsert: true }
        );
    }
};

/**
 * @swagger
 * /api/comments/categories:
 *   get:
 *     summary: Restituisce l'elenco completo di tutte le categorie (predefinite + create dagli utenti)
 *     responses:
 *       200:
 *         description: Lista delle categorie e dettagli sui creatori
 */
router.get("/categories", async (req, res) => {
    try {
        const customCategories = await Category.find({}, "name createdBy createdAt");
        const customNames = customCategories.map((c) => c.name);
        const allCategoryNames = Array.from(
            new Set([...defaultCategories, ...customNames])
        );

        res.json({
            categories: allCategoryNames,
            details: customCategories
        });
    } catch (err) {
        console.error("Errore nel recupero delle categorie:", err);
        res.status(500).json({ error: err.message });
    }
});

/**
 * @swagger
 * /api/comments/my-classifications:
 *   get:
 *     summary: Restituisce tutti i commenti già classificati dall'utente loggato
 *     parameters:
 *       - in: query
 *         name: user
 *         schema:
 *           type: string
 *         required: false
 *         description: Opzionale; se omesso usa automaticamente lo username del token
 *     responses:
 *       200:
 *         description: Lista dei commenti classificati dall'utente con relative categorie
 */
router.get("/my-classifications", async (req, res) => {
    try {
        const targetUser =
            (req.user && req.user.username) ||
            (req.query.user && String(req.query.user).trim());

        if (!targetUser) {
            return res.status(400).json({ error: "Utente non identificato" });
        }

        const docs = await Comment.find({
            "commenti.classifications.user": targetUser
        }).lean();

        const classifiedComments = [];

        for (const doc of docs) {
            const rawComments = Array.isArray(doc.commenti) ? doc.commenti : [];

            rawComments.forEach((c, idx) => {
                const allClassifications = Array.isArray(c.classifications)
                    ? c.classifications
                    : [];

                const myClassifications = allClassifications
                    .filter((cl) => cl.user === targetUser)
                    .sort((a, b) => new Date(b.timestamp || 0) - new Date(a.timestamp || 0));

                if (myClassifications.length > 0) {
                    classifiedComments.push({
                        doi: doc.doi,
                        comment_index: idx,
                        comment_id: c._id ? String(c._id) : `${doc.doi}::${idx}`,
                        html: c.html || "",
                        comment_timestamp: c["comment timestamp"] || "",
                        anon_user: c.anon_user || "",
                        is_from_author: Boolean(c.is_from_author),
                        my_classifications: myClassifications,
                        classifications: allClassifications,
                        last_classified_at: myClassifications[0].timestamp || null
                    });
                }
            });
        }

        // Ordina dalla classificazione più recente alla più vecchia
        classifiedComments.sort(
            (a, b) => new Date(b.last_classified_at || 0) - new Date(a.last_classified_at || 0)
        );

        const uniqueDois = new Set(classifiedComments.map((item) => item.doi));

        res.json({
            user: targetUser,
            total_comments: classifiedComments.length,
            total_dois: uniqueDois.size,
            comments: classifiedComments
        });
    } catch (err) {
        console.error("Errore in /my-classifications:", err);
        res.status(500).json({ error: err.message });
    }
});

/**
 * @swagger
 * /api/comments/random-dois/{N}:
 *   get:
 *     summary: Restituisce solo N DOI randomici (senza commenti), dando priorità ai meno classificati
 *     parameters:
 *       - in: path
 *         name: N
 *         schema:
 *           type: integer
 *         required: false
 *         description: Numero di DOI da restituire (default 1)
 *     responses:
 *       200:
 *         description: Lista di stringhe DOI
 */
router.get(["/random-dois", "/random-dois/:N"], async (req, res) => {
    try {
       const N = Math.max(1, parseInt(req.params.N, 10) || 1);
        const sampleSize = Math.max(50, N * 5);
        const details = req.query.details === "1";

        const rawSample = await Comment.aggregate([
            { $sample: { size: sampleSize } },
            { $project: {
                doi: 1, title: 1, authors: 1, journal: 1, year: 1,
                "commenti.classifications": 1
            } }
        ]);

        rawSample.sort((a, b) => countClassifications(a) - countClassifications(b));

        const selected = rawSample.slice(0, N).map((doc) =>
            details
                ? { doi: doc.doi, title: doc.title || null, authors: doc.authors || [],
                    journal: doc.journal || null, year: doc.year || null }
                : doc.doi
        );
        res.json(selected);
    } catch (err) {
        console.error("Errore in /random-dois:", err);
        res.status(500).json({ error: err.message });
    }
});

/**
 * @swagger
 * /api/comments/random:
 *   get:
 *     summary: Restituisce un singolo DOI randomico con tutti i suoi commenti ordinati per timestamp
 *     responses:
 *       200:
 *         description: Oggetto DOI con la lista dei commenti
 */
router.get("/random", async (req, res) => {
    try {
        const rawSample = await Comment.aggregate([
            { $sample: { size: 50 } }
        ]);

        if (!rawSample || rawSample.length === 0) {
            return res.status(404).json({ error: "Nessun DOI trovato nel database" });
        }

        rawSample.sort((a, b) => countClassifications(a) - countClassifications(b));

        res.json(formatThread(rawSample[0]));
    } catch (err) {
        console.error("Errore in /random:", err);
        res.status(500).json({ error: err.message });
    }
});

/**
 * @swagger
 * /api/comments/by-doi:
 *   get:
 *     summary: Restituisce il DOI e la lista dei suoi commenti già ordinati per timestamp
 *     parameters:
 *       - in: query
 *         name: doi
 *         schema:
 *           type: string
 *         required: true
 *         description: DOI dell'articolo (es. 10.1038/nm.2984)
 *     responses:
 *       200:
 *         description: Oggetto DOI con la lista dei commenti
 */
router.get(["/by-doi", "/by-doi/*doi"], async (req, res) => {
    try {
        const paramDoi = Array.isArray(req.params.doi)
            ? req.params.doi.join("/")
            : req.params.doi;
        const rawDoi = req.query.doi || paramDoi;

        if (!rawDoi) {
            return res.status(400).json({ error: "Parametro 'doi' obbligatorio" });
        }

        let decodedDoi = rawDoi;
        try {
            decodedDoi = decodeURIComponent(rawDoi);
        } catch {
            decodedDoi = rawDoi;
        }

        const doi = decodedDoi.trim().toLowerCase();
        const doc = await Comment.findOne({ doi });

        if (!doc) {
            return res.status(404).json({ error: "Nessun commento trovato per questo DOI" });
        }

        res.json(formatThread(doc));
    } catch (err) {
        console.error("Errore in /by-doi:", err);
        res.status(500).json({ error: err.message });
    }
});

/**
 * @swagger
 * /api/comments/classify:
 *   post:
 *     summary: Salva una classificazione per uno specifico commento di un DOI (e crea la categoria se nuova)
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               doi:
 *                 type: string
 *               comment_index:
 *                 type: integer
 *               comment_id:
 *                 type: string
 *               category:
 *                 type: string
 *               user:
 *                 type: string
 *     responses:
 *       200:
 *         description: Oggetto DOI aggiornato
 */
router.post(["/classify", "/classify/:commentId"], async (req, res) => {
    try {
        const { doi, comment_index, category } = req.body;
        const effectiveUser =
            (req.user && req.user.username) ||
            (req.body.user && String(req.body.user).trim());
        const commentId = req.params.commentId || req.body.comment_id;

        if (!category || !effectiveUser) {
            return res.status(400).json({ error: "I campi 'category' e 'user' sono obbligatori" });
        }

        const cleanCategory = String(category).trim().toLowerCase();
        if (cleanCategory.length === 0) {
            return res.status(400).json({ error: "La categoria non può essere vuota" });
        }

        const classificationEntry = {
            category: cleanCategory,
            user: effectiveUser,
            timestamp: new Date()
        };

        let updatedDoc = null;

        // Caso 1: identificazione tramite DOI + comment_index
        if (doi !== undefined && comment_index !== undefined) {
            const idx = parseInt(comment_index, 10);
            if (Number.isNaN(idx) || idx < 0) {
                return res.status(400).json({ error: "'comment_index' non valido" });
            }

            const cleanDoi = String(doi).trim().toLowerCase();
            updatedDoc = await Comment.findOneAndUpdate(
                {
                    doi: cleanDoi,
                    [`commenti.${idx}`]: { $exists: true }
                },
                {
                    $push: { [`commenti.${idx}.classifications`]: classificationEntry }
                },
                { new: true }
            );
        }
        // Caso 2: identificazione tramite ObjectId del singolo subdocumento commento
        else if (commentId && mongoose.Types.ObjectId.isValid(commentId)) {
            updatedDoc = await Comment.findOneAndUpdate(
                { "commenti._id": commentId },
                { $push: { "commenti.$.classifications": classificationEntry } },
                { new: true }
            );
        } else {
            return res.status(400).json({
                error: "Fornisci ('doi' e 'comment_index') oppure un 'comment_id' valido"
            });
        }

        if (!updatedDoc) {
            return res.status(404).json({ error: "DOI o commento non trovato" });
        }

        await registerCustomCategory(cleanCategory, effectiveUser);

        res.json(formatThread(updatedDoc));
    } catch (err) {
        console.error("Errore in /classify:", err);
        res.status(500).json({ error: err.message });
    }
});

module.exports = router;