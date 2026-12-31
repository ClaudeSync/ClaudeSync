//! Shared prompts: a small set of notes both people can edit. Last writer wins per note,
//! so the two copies always converge no matter who was offline.
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

pub const MAX_NOTES: usize = 500;
/// Deleted notes stay as empty marks, so that an old copy cannot bring them back. They do not count as notes, but even
/// they have an end.
const MAX_KEPT: usize = 20_000;
/// No real note is changed this often. A higher number could not be counted up any more.
const MAX_REV: u64 = 1 << 53;
pub const MAX_TEXT: usize = 200_000;

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Note {
    pub id: String,
    pub title: String,
    pub text: String,
    /// Display name of the last editor.
    pub author: String,
    /// Device that made the last edit; breaks ties.
    pub device: String,
    pub rev: u64,
    #[serde(default)]
    pub deleted: bool,
}

pub fn clamp(s: &mut String, max: usize) {
    if s.len() > max {
        let mut end = max;
        while !s.is_char_boundary(end) {
            end -= 1;
        }
        s.truncate(end);
    }
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct Notes(BTreeMap<String, Note>);

impl Notes {
    pub fn all(&self) -> impl Iterator<Item = &Note> {
        self.0.values()
    }

    /// A change made on this computer. Returns the note as it must be sent to the friend.
    pub fn edit(&mut self, mut note: Note) -> Option<Note> {
        note.rev = self.0.get(&note.id).map_or(0, |n| n.rev).saturating_add(1);
        if note.deleted {
            note.title.clear();
            note.text.clear();
        }
        self.merge(note.clone()).then_some(note)
    }

    /// A change that arrived from the friend. Returns whether anything changed here.
    pub fn merge(&mut self, mut note: Note) -> bool {
        clamp(&mut note.title, 200);
        clamp(&mut note.text, MAX_TEXT);
        clamp(&mut note.author, 60);
        if note.id.is_empty() || note.id.len() > 64 || note.device.len() > 64 || note.rev > MAX_REV {
            return false;
        }
        let old = self.0.get(&note.id);
        let one_more = !note.deleted && old.is_none_or(|n| n.deleted);
        if one_more && self.0.values().filter(|n| !n.deleted).count() >= MAX_NOTES || old.is_none() && self.0.len() >= MAX_KEPT {
            return false;
        }
        match old {
            // Content is the last tie-breaker, so equal revisions can never leave the two sides different.
            Some(old) if (old.rev, &old.device, &old.text, &old.title, old.deleted) >= (note.rev, &note.device, &note.text, &note.title, note.deleted) => false,
            _ => {
                self.0.insert(note.id.clone(), note);
                true
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn note(id: &str, text: &str, device: &str) -> Note {
        Note { id: id.into(), text: text.into(), device: device.into(), ..Default::default() }
    }

    #[test]
    fn offline_edits_converge() {
        let (mut a, mut b) = (Notes::default(), Notes::default());
        let first = a.edit(note("1", "start", "A")).unwrap();
        assert!(b.merge(first.clone()));
        assert!(!b.merge(first), "replays are ignored");
        // Both edit while disconnected, then exchange everything in either order.
        a.edit(note("1", "from A", "A"));
        b.edit(note("1", "from B", "B"));
        a.edit(note("2", "only A", "A"));
        let (from_a, from_b): (Vec<_>, Vec<_>) = (a.all().cloned().collect(), b.all().cloned().collect());
        from_a.into_iter().rev().for_each(|n| { b.merge(n); });
        from_b.into_iter().for_each(|n| { a.merge(n); });
        assert_eq!(a.all().collect::<Vec<_>>(), b.all().collect::<Vec<_>>());
        assert_eq!(a.all().count(), 2);
    }

    #[test]
    fn deletes_stick() {
        let (mut a, mut b) = (Notes::default(), Notes::default());
        let n = a.edit(note("1", "secret", "A")).unwrap();
        b.merge(n.clone());
        let gone = b.edit(Note { deleted: true, ..note("1", "secret", "B") }).unwrap();
        assert!(gone.text.is_empty());
        assert!(a.merge(gone));
        assert!(!a.merge(n), "the old copy cannot come back");
        assert!(a.all().all(|n| n.deleted));
    }

    #[test]
    fn deleted_notes_make_room() {
        let (mut a, mut b) = (Notes::default(), Notes::default());
        for i in 0..MAX_NOTES + 20 {
            let id = format!("old{i}");
            for n in [note(&id, "x", "A"), Note { deleted: true, ..note(&id, "", "A") }] {
                let sent = a.edit(n).expect("deleted notes do not fill the list");
                assert!(b.merge(sent));
            }
        }
        for i in 0..MAX_NOTES {
            assert!(b.merge(a.edit(note(&i.to_string(), "x", "A")).unwrap()));
        }
        assert!(a.edit(note("one more", "x", "A")).is_none(), "but the list has an end");
        assert!(a.edit(note("old1", "x", "A")).is_none(), "also for one that comes back");
        assert!(a.edit(note("0", "changed", "A")).is_some());
        assert!(a.edit(Note { deleted: true, ..note("1", "", "A") }).is_some());
        assert!(a.edit(note("one more", "x", "A")).is_some());
    }

    #[test]
    fn a_broken_counter_cannot_lock_a_note() {
        let mut a = Notes::default();
        a.edit(note("1", "mine", "A")).unwrap();
        assert!(!a.merge(Note { rev: u64::MAX, ..note("1", "stuck", "B") }));
        assert_eq!(a.edit(note("1", "still mine", "A")).unwrap().rev, 2);
    }

    #[test]
    fn oversized_input_is_cut_on_a_character() {
        let mut s = "é".repeat(10);
        clamp(&mut s, 5);
        assert_eq!(s, "éé");
    }
}
