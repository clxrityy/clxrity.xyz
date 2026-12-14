# hbd.clxrity.xyz

The official repository for the [hbd](https://hbd.clxrity.xyz) Discord bot.

> - [Top.gg Listing](https://top.gg/bot/1211045842362966077)

---

- [Terms of Service](https://hbd.clxrity.xyz/terms)
- [Privacy Policy](https://hbd.clxrity.xyz/privacy)
- [Support Server](https://discord.gg/n65AVpTFNf)

---

> Previously hosted at [mjanglin.com/hbd](https://github.com/clxrityy/mjanglin.com/tree/hbd)

A Discord bot for managing and celebrating user birthdays within a server, with additional features like astrology and holiday information.

## Built with

- [Next.js](https://nextjs.org/) (standalone Node server) for the site, dashboard and the Discord HTTP interactions endpoint.
- [Prisma](https://www.prisma.io/) & self-hosted [PostgreSQL](https://www.postgresql.org/), via `@prisma/adapter-pg`.
- [topnetio](https://github.com/clxrityy/topnetio) for deployment: Docker Compose on a VPS behind a Cloudflare Tunnel.
- [Zod](https://zod.dev/) for schema validation.
- [NextAuth.js](https://next-auth.js.org/) for authentication.
- [TweetNaCl](https://tweetnacl.js.org/) for secure request verification.

## Features

#### Core Features

- **Birthday Management**: Users can set and manage their birthdays, and the bot will send birthday wishes in the server.
- **Astrology**: Provides users with their astrological sign and related information.
- **Holiday Information**: Shares information about upcoming holidays.
- **Guild Management**: Admins can configure settings for their server, including channels and roles.
- **Secure Interactions**: All interactions are verified for authenticity using public key cryptography.
- **Scalable Architecture**: Designed to handle multiple servers and users efficiently.
- **User-Friendly Commands**: Easy-to-use slash commands for interacting with the bot.
- **Responsive Design**: Built with modern web technologies for a seamless user experience.

#### Web Features

- **Dashboard**: A web dashboard for users to manage their settings and view information.
- **Authentication**: Secure login using Discord OAuth2.
- **Responsive UI**: Built with React and custom CSS for a clean and modern look.
- **API Endpoints**: RESTful API endpoints for bot and web interactions.

#### Handler Features

- **Command Handling**: Efficiently processes and routes user commands to the appropriate handlers.
- **Context Management**: Maintains context information (e.g., user, guild) throughout the command lifecycle.
- **Error Handling**: Centralized error handling for all commands, with user-friendly feedback.
- **Logging**: Comprehensive logging of command usage and errors for monitoring and debugging.
- **Rate Limiting**: Prevents abuse by limiting the number of commands a user can issue in a given timeframe.
- **Event Handling**: Listens for custom events and triggers appropriate actions.

---