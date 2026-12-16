"""The database layer. Set TEST_DATABASE_URL to also run everything against PostgreSQL."""
import shutil

import pytest
from conftest import make_pdf
from fastapi.testclient import TestClient

from app import db
from app.api import app
from app.books import files, importer


def test_rows_read_by_name_and_position(data_dir):
    db.run("INSERT INTO setting (key, value) VALUES (?, ?)", "k", "v")
    with db.connect() as c:
        row = c.execute("SELECT key, value FROM setting").fetchone()
    assert (row["key"], row[1], dict(row), list(row)) == ("k", "v", {"key": "k", "value": "v"}, ["k", "v"])


def test_only_prisma_options_are_removed_from_the_address():
    url = "postgresql://u:p%40ss@host:6543/db?pgbouncer=true&sslmode=require&connection_limit=1"
    assert db._libpq_url(url) == "postgresql://u:p%40ss@host:6543/db?sslmode=require"


def test_book_still_opens_after_the_server_disk_is_wiped(data_dir, tmp_path):
    if not db.postgres_url():
        pytest.skip("only a PostgreSQL library keeps its own copy of the PDF")
    book_id = importer.add_book(make_pdf(tmp_path / "b.pdf"))
    client = TestClient(app)
    section = client.get("/api/library").json()["books"][0]["chapters"][0]["sections"][0]["id"]
    assert client.get(f"/api/sections/{section}").status_code == 200

    shutil.rmtree(data_dir)  # what a free web server does when it restarts

    assert client.get(f"/api/books/{book_id}/pages/1").status_code == 200
    assert client.get(f"/api/sections/{section}/layout").status_code == 200
    assert files.pdf_path(book_id).read_bytes().startswith(b"%PDF")


def test_missing_pdf_is_explained(data_dir, tmp_path):
    book_id = importer.add_book(make_pdf(tmp_path / "b.pdf"))
    shutil.rmtree(data_dir / "books")
    db.run("DELETE FROM book_file")
    with pytest.raises(RuntimeError, match="add it again"):
        files.pdf_path(book_id)
