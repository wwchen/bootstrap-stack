// Stands in for `@electric-sql/pglite-socket` in an app's dependencies. pglite-socket handles a closed connection one tick later, and that cleanup reads the transaction state of the database the server was given. `stop()` here leaves one such cleanup queued, as the server does for a connection whose close event fired in the turn it stops in.
const { events } = require("@electric-sql/pglite");

class PGLiteSocketServer {
  constructor({ db }) {
    this.db = db;
  }

  async start() {}

  getServerConn() {
    return "127.0.0.1:5432";
  }

  async stop() {
    events.push("server stopped");
    setImmediate(() => {
      try {
        this.db.isInTransaction();
        events.push("connection cleaned up");
      } catch {
        events.push("connection cleanup failed");
      }
    });
  }
}

module.exports = { PGLiteSocketServer };
