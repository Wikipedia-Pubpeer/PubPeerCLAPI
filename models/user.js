const mongoose = require("mongoose");

const UserSchema = new mongoose.Schema({
    username: {
        type: String,
        required: true,
        unique: true,
        trim: true
    },
    password: {
        type: String,
        required: true
    },
    group: {
        type: String,
        required: true,
        trim: true,
        index: true
    }
}, { timestamps: true });

module.exports = mongoose.model("User", UserSchema);