require("dotenv").config();
const express = require("express");
const mongoose = require("mongoose");
const cors = require("cors");
const bodyParser = require("body-parser");
const swaggerJsDoc = require("swagger-jsdoc");
const swaggerUi = require("swagger-ui-express");

const commentRoutes = require("./routes/comments");
const userRoutes = require("./routes/users");
const adminRoutes = require("./routes/admin");
const { verifyUserToken } = require("./utils/auth");

const app = express();
const port = process.env.PORT || 3000;

// ----------------- MIDDLEWARE -----------------
app.use(cors());
app.use(bodyParser.json());

const PUBLIC_PATHS = new Set(["/api/users/register", "/api/users/login"]);

app.use((req, res, next) => {
  const cleanPath = req.path.replace(/\/+$/, "") || "/";
  // /api/admin/* è protetto dal proprio middleware (header x-admin-key)
  if (cleanPath.startsWith("/api-docs") || cleanPath.startsWith("/api/admin") || PUBLIC_PATHS.has(cleanPath)) {
    return next();
  }

  // Accetta il token sia su header "x-api-key" sia su "Authorization: Bearer <token>"
  const authHeader = req.header("authorization");
  const bearerToken = authHeader && authHeader.startsWith("Bearer ")
    ? authHeader.slice(7).trim()
    : null;
  const token = req.header("x-api-key") || bearerToken;

  const decodedUser = verifyUserToken(token);
  if (!decodedUser) {
    return res.status(401).json({ error: "Unauthorized: effettua il login per accedere" });
  }

  // Rende username e group disponibili in tutte le rotte protette
  req.user = decodedUser;
  next();
});

// ----------------- SWAGGER CONFIG -----------------
const swaggerOptions = {
  swaggerDefinition: {
    openapi: "3.0.0",
    info: {
      title: "Comment Classifier API",
      version: "1.0.0",
      description: "API per classificazione commenti PubPeer",
    },
    servers: [
      {
        url: process.env.NODE_ENV === "production"
          ? "https://pubpeerclassifierapi.onrender.com/"
          : `http://localhost:${port}`,
      },
    ],
    components: {
      securitySchemes: {
        ApiKeyAuth: {
          type: "apiKey",
          in: "header",
          name: "x-api-key",
        },
      },
    },
    security: [{ ApiKeyAuth: [] }],
  },
  apis: ["./routes/*.js"],
};

const swaggerDocs = swaggerJsDoc(swaggerOptions);
app.use("/api-docs", swaggerUi.serve, swaggerUi.setup(swaggerDocs));

// ----------------- ROUTES -----------------
app.use("/api/comments", commentRoutes);
app.use("/api/users", userRoutes);
app.use("/api/admin", adminRoutes);

app.get("/", (req, res) => {
  res.send("Server Node.js con MongoDB e Swagger funzionante!");
});

// ----------------- CONNECT MONGODB -----------------
mongoose
  .connect(process.env.DB_URI)
  .then(() => {
    console.log("MongoDB connesso");
    app.listen(port, () => console.log(`Server running on port ${port}`));
  })
  .catch((err) => console.error("Errore connessione MongoDB:", err));