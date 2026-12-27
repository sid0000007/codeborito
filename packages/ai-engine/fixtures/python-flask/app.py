import os

from flask import Flask, jsonify, request
from sqlalchemy import create_engine
from sqlalchemy.orm import Session

from models import Note

app = Flask(__name__)
engine = create_engine(os.environ.get("DATABASE_URL", "sqlite:///notes.db"))


@app.route("/notes", methods=["GET"])
def list_notes():
    with Session(engine) as session:
        return jsonify([n.title for n in session.query(Note).all()])


@app.post("/notes")
def create_note():
    with Session(engine) as session:
        session.add(Note(title=request.json["title"]))
        session.commit()
    return "", 201
