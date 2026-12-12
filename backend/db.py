from pathlib import Path

from pgvector.psycopg import register_vector
from psycopg.rows import dict_row
from psycopg_pool import ConnectionPool

from config import DATABASE_URL

SCHEMA_FILE = Path(__file__).parent / "schema.sql"


def configure(conn):
    register_vector(conn)
    conn.commit()


def init_db() -> None:
    """Create the vector extension, tables and indexes if they don't exist yet."""
    import psycopg

    # A plain connection (not from the pool): register_vector would fail
    # before the vector extension exists on a brand-new database.
    with psycopg.connect(DATABASE_URL, autocommit=True) as conn:
        conn.execute(SCHEMA_FILE.read_text(encoding="utf-8"))


pool = ConnectionPool(
    conninfo=DATABASE_URL,
    min_size=1,
    max_size=10,
    configure=configure,
    kwargs={"row_factory": dict_row},
    open=False,  # opened in main.py's lifespan, after init_db() has run
)
