import fs from "fs";
import path from "path";
import os from "os";
import crypto from "crypto";
import type { Note } from "./contracts.shared";

const NOTES_DIR = path.join(os.homedir(), ".paseo", "quick-notes");
const NOTES_FILE = path.join(NOTES_DIR, "notes.json");

function ensureDir(): void {
  if (!fs.existsSync(NOTES_DIR)) {
    fs.mkdirSync(NOTES_DIR, { recursive: true });
  }
}

function loadNotes(): Note[] {
  ensureDir();
  try {
    if (!fs.existsSync(NOTES_FILE)) return [];
    const raw = fs.readFileSync(NOTES_FILE, "utf-8");
    return JSON.parse(raw);
  } catch {
    return [];
  }
}

function saveNotes(notes: Note[]): void {
  ensureDir();
  fs.writeFileSync(NOTES_FILE, JSON.stringify(notes, null, 2), "utf-8");
}

export function handleListNotes() {
  const notes = loadNotes();
  notes.sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
  return { notes };
}

export function handleCreateNote(input: { content: string }) {
  const now = new Date().toISOString();
  const note: Note = {
    id: crypto.randomUUID(),
    content: input.content,
    createdAt: now,
    updatedAt: now,
  };
  const notes = loadNotes();
  notes.push(note);
  saveNotes(notes);
  return { note };
}

export function handleUpdateNote(input: { id: string; content: string }) {
  const notes = loadNotes();
  const idx = notes.findIndex((n) => n.id === input.id);
  if (idx === -1) {
    return { note: { id: input.id, content: input.content, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() } };
  }
  notes[idx] = { ...notes[idx], content: input.content, updatedAt: new Date().toISOString() };
  saveNotes(notes);
  return { note: notes[idx] };
}

export function handleDeleteNote(input: { id: string }) {
  const notes = loadNotes();
  const filtered = notes.filter((n) => n.id !== input.id);
  if (filtered.length === notes.length) return { success: false };
  saveNotes(filtered);
  return { success: true };
}
