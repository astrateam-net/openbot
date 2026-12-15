"""Split upstream SQLite migrations at complete statements, including triggers."""
import json
from pathlib import Path
import sqlite3

result = {}
upstream = sorted(Path("lib/openbot/apps/auth-api/migrations").glob("*.sql"))
for path in [*upstream, Path(__file__).with_name("coder.sql")]:
    statements = []
    sql = ""
    for char in path.read_text():
        sql += char
        if char == ";" and sqlite3.complete_statement(sql):
            statements.append(sql.strip())
            sql = ""
    if sql.strip():
        raise ValueError(f"Incomplete migration {path.name}")
    result[path.name] = statements
print(json.dumps(result))
