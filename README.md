# Pennywise

A personal budgeting web app built with React 18 + Vite and Firebase (Auth + Firestore). Track paychecks, expenses, fixed bills, savings goals, and net worth — with household sharing so family members see the same data.

## Features

- Email/password authentication with household sharing (invite code)
- Paycheck allocation waterfall: Fixed expenses → Variable budgets → Savings → Investing
- Dashboard with rollover tracking per category
- Month view with expense log, paycheck history, and fixed expense checklist
- Annual summary with charts (Recharts)
- Net worth tracker with monthly snapshots
- Virtual transfer system between categories, savings buckets, and external accounts
- Settings: categories, fixed expenses, savings goals, credit cards, reconciliation
- CSV export of transactions

## Firebase Setup (Step-by-Step)

This app uses Firebase for authentication and data storage. Here's how to set it up from scratch — no prior Firebase experience needed.

### Step 1: Create a Firebase Project

1. Go to **[Firebase Console](https://console.firebase.google.com)**
2. Click **"Create a project"** (or "Add project")
3. Give it a name (e.g., `pennywise`) and click Continue
4. You can disable Google Analytics (not needed) — click Continue
5. Wait for the project to be created, then click Continue

### Step 2: Enable Email/Password Authentication

1. In the Firebase Console sidebar, click **Build → Authentication**
2. Click **"Get started"**
3. Under **Sign-in method**, click **Email/Password**
4. Toggle the first switch to **Enable** (leave "Email link" disabled)
5. Click **Save**

### Step 3: Create the Firestore Database

1. In the sidebar, click **Build → Firestore Database**
2. Click **"Create database"**
3. Choose a location closest to you (e.g., `us-central1` for US users) — this cannot be changed later
4. Select **"Start in production mode"** — click Create
5. Wait for it to initialize

### Step 4: Register a Web App & Get Config Values

1. Go to **Project Settings** (gear icon in the sidebar, top left)
2. Scroll down to **"Your apps"** and click the **web icon** (`</>`)
3. Give it a nickname (e.g., `pennywise-web`) — you do NOT need Firebase Hosting
4. Click **Register app**
5. You'll see a code block with your Firebase config. Copy these values:

```
apiKey: "AIza..."
authDomain: "your-project.firebaseapp.com"
projectId: "your-project-id"
storageBucket: "your-project.firebasestorage.app"
messagingSenderId: "123456789"
appId: "1:123456789:web:abc123"
```

### Step 5: Deploy Firestore Security Rules

The app includes security rules that protect each household's data. You need to deploy them to Firebase.

1. Install the Firebase CLI (one-time):
```bash
npm install -g firebase-tools
```

2. Log in to your Firebase account:
```bash
firebase login
```

3. Set your project as the active project:
```bash
firebase use your-project-id
```

4. Deploy the rules:
```bash
firebase deploy --only firestore:rules,firestore:indexes
```

You should see "Deploy complete!" — your Firestore is now secured.

## Local Development Setup

### 1. Clone & install

```bash
git clone https://github.com/brodemcd-pixel/pennywise.git
cd pennywise
npm install
```

### 2. Configure environment variables

Copy `.env.example` to `.env` and fill in the Firebase values from Step 4 above:

```bash
cp .env.example .env
```

Your `.env` should look like:
```env
VITE_FIREBASE_API_KEY=AIza...
VITE_FIREBASE_AUTH_DOMAIN=your-project.firebaseapp.com
VITE_FIREBASE_PROJECT_ID=your-project-id
VITE_FIREBASE_STORAGE_BUCKET=your-project.firebasestorage.app
VITE_FIREBASE_MESSAGING_SENDER_ID=123456789
VITE_FIREBASE_APP_ID=1:123456789:web:abc123
```

### 3. Run the dev server

```bash
npm run dev
```

App runs at `http://localhost:5173`.

### 4. Create your account

1. Open the app in your browser
2. Register with an email and password
3. The Setup wizard will walk you through:
   - Entering your checking and savings account balances
   - Allocating your initial monthly budgets
4. Once setup is complete, you're in!

## Deployment (Netlify)

1. Push your repo to GitHub
2. Go to [Netlify](https://app.netlify.com) and click **"Add new site" → "Import an existing project"**
3. Connect your GitHub account and select the `pennywise` repo
4. Build settings (should auto-detect from `netlify.toml`):
   - Build command: `npm run build`
   - Publish directory: `dist`
5. Go to **Site settings → Environment variables** and add all six `VITE_FIREBASE_*` variables
6. Trigger a redeploy — your app is live!

The `netlify.toml` handles SPA routing redirects automatically.

## Household Sharing

One person creates an account and becomes the **owner**. They get an 8-character invite code in Settings. A second person registers, then enters the invite code — all their reads/writes go through the owner's Firestore path, so both see the same budget data in real time.

## Project Structure

```
src/
  firebase.js          # Firebase init (reads from env vars)
  App.jsx              # Root: auth gate, setup flow, nav routing
  main.jsx
  index.css            # Global CSS variables and resets
  components/          # CategoryBar, PaycheckForm, ExpenseForm, ...
  contexts/            # HouseholdContext (resolves dataUid)
  hooks/               # useMonthData
  pages/               # Dashboard, MonthView, AnnualSummary, Settings, NetWorth
  utils/               # allocationEngine, budgetMath, constants, firestore
firestore.rules        # Firestore security rules
firestore.indexes.json # Composite indexes for Firestore queries
netlify.toml           # Netlify build + SPA redirect config
.env.example           # Template — copy to .env and fill in values
```

## License

MIT
