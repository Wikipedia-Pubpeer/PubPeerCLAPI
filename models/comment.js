const mongoose = require("mongoose");

const ClassificationSchema = new mongoose.Schema({
    category: {
        type: String,
        required: true,
        lowercase: true,
        trim: true
    },
    user: {
        type: String,
        required: true,
        trim: true
    },
    timestamp: {
        type: Date,
        default: Date.now
    }
}, { _id: false });

const SingleCommentSchema = new mongoose.Schema({
    doi: { type: String, required: true },
    html: { type: String, required: true },
    "comment timestamp": { type: String, default: "" },
    anon_user: { type: String, default: "" },
    is_from_author: { type: mongoose.Schema.Types.Mixed, default: 0 },
    classifications: {
        type: [ClassificationSchema],
        default: []
    }
});

const DoiThreadSchema = new mongoose.Schema({
    doi: {
        type: String,
        required: true,
        unique: true,
        lowercase: true,
        trim: true
    },
    num_commenti: {
        type: Number,
        default: 0
    },
    title:     { type: String, default: null },
    authors:   { type: [String], default: [] },
    journal:   { type: String, default: null },
    year:      { type: Number, default: null },
    publisher: { type: String, default: null },
    abstract:  { type: String, default: null },
    url:       { type: String, default: null },
    crossref_status: { type: String, default: null }, // ok | not_found | error
    commenti: {
        type: [SingleCommentSchema],
        default: []
    }
}, { timestamps: true });

module.exports = mongoose.model("Comment", DoiThreadSchema);