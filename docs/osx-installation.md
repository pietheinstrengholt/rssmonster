---
layout: page
title: macOS Installation
parent: Getting Started
nav_order: 3
---

# RSSMonster macOS Installation

This guide describes how to install RSSMonster locally on macOS for development.

It assumes a fresh Mac and installs:

* Apple Command Line Tools
* Homebrew
* Git
* Node.js 24
* npm
* PostgreSQL 18
* RSSMonster client dependencies
* RSSMonster server dependencies
* Local PostgreSQL database and user

The instructions below are primarily written for Apple Silicon Macs.

## 1. Install Apple Command Line Tools

Open Terminal and run:

```bash
xcode-select --install
```

Follow the installation dialog.

You can verify the installation with:

```bash
xcode-select -p
```

## 2. Install Homebrew

Install Homebrew:

```bash
/bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"
```

On Apple Silicon, add Homebrew to your shell environment:

```bash
echo 'eval "$(/opt/homebrew/bin/brew shellenv)"' >> ~/.zprofile
eval "$(/opt/homebrew/bin/brew shellenv)"
```

Verify the installation:

```bash
brew --version
brew doctor
```

## 3. Install Git

Install Git through Homebrew:

```bash
brew install git
```

Verify:

```bash
git --version
```

Optionally configure your Git identity:

```bash
git config --global user.name "Your Name"
git config --global user.email "your-email@example.com"
```

## 4. Install Node.js 24

RSSMonster uses Node.js 24.

Install the versioned Homebrew package:

```bash
brew install node@24
```

Add it to your shell path:

```bash
echo 'export PATH="/opt/homebrew/opt/node@24/bin:$PATH"' >> ~/.zshrc
source ~/.zshrc
```

Verify Node.js and npm:

```bash
node --version
npm --version
```

For this guide, verify that Node.js reports `v24.x.x`.

npm is included with Node.js and does not need to be installed separately.

## 5. Install PostgreSQL 18

```bash
brew install postgresql@18
export PATH="$(brew --prefix postgresql@18)/bin:$PATH"
brew services start postgresql@18
```

## 6. Create the RSSMonster Database

```bash
createuser --pwprompt rssmonster
createdb -O rssmonster rssmonster
psql -h localhost -U rssmonster -d rssmonster -c 'SELECT current_user'
```

## 7. Clone RSSMonster

Choose a directory for your projects:

```bash
mkdir -p ~/Projects
cd ~/Projects
```

Clone RSSMonster:

```bash
git clone --branch rssmonster-3.0 https://github.com/pietheinstrengholt/rssmonster.git
cd rssmonster
```

Verify the repository:

```bash
git status
git remote -v
```

## 8. Install Client Dependencies

Enter the client directory:

```bash
cd client
```

Install dependencies:

```bash
npm install
```

Alternatively, when the existing `package-lock.json` should be followed exactly:

```bash
npm ci
```

Create the local client environment configuration:

```bash
cp .env.example .env
```

Return to the repository root:

```bash
cd ..
```

## 9. Install Server Dependencies

Enter the server directory:

```bash
cd server
```

Install dependencies:

```bash
npm install
```

Or:

```bash
npm ci
```

Create the server environment configuration:

```bash
cp .env.example .env
```

## 10. Configure and start RSSMonster

Set the database host to `localhost`, the database and username to `rssmonster`
and the password to the value from step 6 in `server/.env`. Generate independent
secrets as described in [Configuration]({% link configuration.md %}).
Follow [manual installation]({% link getting-started.md %}#manual-installation)
from the repository root to initialize the schema, build the client and start
the server and workers. For development see [Contributing]({% link contributing.md %}).
