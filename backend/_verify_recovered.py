"""Verify the recovered database against the application's models and API."""
import json
import os
import sqlite3
import sys
from pathlib import Path

BACKEND = Path(__file__).resolve().parent
sys.path.insert(0, str(BACKEND))

DATA = BACKEND / "data"
RECOVERED = DATA / "recovered.db"

con = sqlite3.connect(RECOVERED)
con.row_factory = sqlite3.Row

print("=== representative values ===")

print("\nstations:")
for r in con.execute(
        "select id, station_id, station_name, district, level, unit, "
        "danger_level, latitude, longitude, source, is_synthetic "
        "from station_observations order by station_id"):
    print("  ", dict(r))

print("\nagents:")
for r in con.execute("select id, name, agent_type, status from agents"):
    print("  ", dict(r))

print("\nteams:")
for r in con.execute("select id, name, district, zone, status from teams"):
    print("  ", dict(r))

print("\nteam skills for TEAM-SUN-01:")
for r in con.execute(
        "select team_id, skill, proficiency from team_skills "
        "where team_id='TEAM-SUN-01' order by proficiency desc"):
    print("  ", dict(r))

print("\nincidents (first 3):")
for r in con.execute(
        "select id, title, category, severity, status, district, "
        "is_synthetic, created_by from incidents limit 3"):
    print("  ", dict(r))

print("\ndocuments:")
for r in con.execute("select id, title, file_type, version, status, visibility "
                      "from documents"):
    print("  ", dict(r))

print("\ndocument_chunks:")
for r in con.execute("select id, document_id, chunk_index, page_number, "
                      "substr(content,1,60) as content from document_chunks"):
    print("  ", dict(r))

print("\napprovals (first 2):")
for r in con.execute(
        "select id, incident_id, task_id, status, version, reviewer_id, "
        "substr(recommendation_json,1,80) as rec from approvals limit 2"):
    print("  ", dict(r))

print("\ncircuit_breaker_states:")
for r in con.execute("select id, agent_id, state, trip_count, tripped_at "
                      "from circuit_breaker_states"):
    print("  ", dict(r))

print("\nrisk_assessments (first 2):")
for r in con.execute(
        "select id, incident_id, score, risk_level, model_version from "
        "risk_assessments limit 2"):
    print("  ", dict(r))

print("\n=== key aggregates the API relies on ===")
print("  incidents by severity:",
      con.execute("select severity, count(*) from incidents group by 1").fetchall())
print("  tasks by status:",
      con.execute("select status, count(*) from tasks group by 1").fetchall())
print("  agent_runs by status:",
      con.execute("select status, count(*) from agent_runs group by 1").fetchall())
print("  observations per station:",
      con.execute("select station_id, count(*) from station_observations "
                   "group by 1").fetchall())
print("  max observation time:",
      con.execute("select max(recorded_at) from station_observations").fetchone()[0])
print("  users:", con.execute("select email, role, is_active from users").fetchall())
con.close()
