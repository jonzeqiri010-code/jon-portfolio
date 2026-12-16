# J.Z. Portfolio

A responsive personal portfolio with a small Node.js backend and a private admin editor. It uses Node's built-in modules only: no npm dependencies.

## Requirements
- Node.js 20 or newer

## Run locally
1. Open this folder in a terminal.
2. Copy `.env.example` to `.env` and change the admin password and session secret before exposing the site publicly.
3. Start the server:

   ```bash
   npm start
   ```

4. Open `http://localhost:3000`.
5. Admin editor: `http://localhost:3000/admin.html`.

The server reads environment variables supplied by the shell/hosting platform. Node does not automatically load `.env` files without a package, so for local use either set the variables in your terminal or use the defaults temporarily. Never deploy with the default admin password.

## Edit portfolio content
Use the admin panel to edit the profile, skills, services, projects and social links. Content is stored in `data/content.json`.

## API
- `GET /api/content` — public portfolio content
- `GET /api/session` — admin session status
- `POST /api/login` — create admin session
- `POST /api/logout` — end admin session
- `PUT /api/content` — update content (admin session required)

## Before production
This is a functional starter, not yet a production deployment. Before publishing, add persistent session storage, login rate limiting, CSRF protection, HTTPS, backups, and a proper database if multiple users or high traffic are expected. Then test all API requests in Postman, containerize with Docker, and deploy.
