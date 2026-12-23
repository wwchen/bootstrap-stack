// Stands in for `@electric-sql/pglite` in an app's dependencies. `events` is the order of the calls a test asserts on; as with PGlite, reading the transaction state of a closed database throws.
const events = [];

class PGlite {
  static async create() {
    return new PGlite();
  }

  closed = false;

  isInTransaction() {
    if (this.closed) throw new TypeError("the database is closed");
    return false;
  }

  async close() {
    this.closed = true;
    events.push("database closed");
  }
}

module.exports = { PGlite, events };
