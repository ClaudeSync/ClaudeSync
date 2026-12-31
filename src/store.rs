//! JSON files in the user's profile. Writes go to a temporary file first, so a crash or a power
//! cut can never leave a half-written file; the previous version is kept as a backup.
use anyhow::{Context, Result};
use serde::{Serialize, de::DeserializeOwned};
use std::{fs, io::Write, path::{Path, PathBuf}};

pub struct Store {
    dir: PathBuf,
}

impl Store {
    pub fn open(dir: PathBuf) -> Result<Self> {
        fs::create_dir_all(&dir).with_context(|| format!("cannot create {}", dir.display()))?;
        Ok(Self { dir })
    }

    pub fn dir(&self) -> &Path {
        &self.dir
    }

    pub fn load<T: DeserializeOwned>(&self, name: &str) -> Option<T> {
        [name.to_string(), format!("{name}.bak")].iter().find_map(|file| {
            let bytes = fs::read(self.dir.join(file)).ok()?;
            serde_json::from_slice(&bytes).ok()
        })
    }

    pub fn save<T: Serialize>(&self, name: &str, value: &T) -> Result<()> {
        let path = self.dir.join(name);
        let tmp = self.dir.join(format!("{name}.tmp"));
        let bytes = serde_json::to_vec(value)?;
        let old = fs::read(&path).ok();
        if old.as_deref() == Some(&bytes) {
            return Ok(());
        }
        let mut file = fs::File::create(&tmp)?;
        file.write_all(&bytes)?;
        file.sync_all()?;
        drop(file);
        // Only a readable file may replace the backup.
        if old.is_some_and(|o| serde_json::from_slice::<serde_json::Value>(&o).is_ok()) {
            let _ = fs::copy(&path, self.dir.join(format!("{name}.bak")));
        }
        fs::rename(&tmp, &path)?;
        Ok(())
    }

    pub fn remove(&self, name: &str) {
        for file in [name.to_string(), format!("{name}.bak"), format!("{name}.tmp")] {
            let _ = fs::remove_file(self.dir.join(file));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn survives_a_corrupt_file() {
        let dir = std::env::temp_dir().join(format!("claudesync-store-{}", rand::random::<u64>()));
        let s = Store::open(dir.clone()).unwrap();
        assert_eq!(s.load::<Vec<u8>>("a.json"), None);
        s.save("a.json", &vec![1u8]).unwrap();
        s.save("a.json", &vec![2u8]).unwrap();
        assert_eq!(s.load::<Vec<u8>>("a.json"), Some(vec![2]));
        fs::write(dir.join("a.json"), b"\0\0\0").unwrap();
        assert_eq!(s.load::<Vec<u8>>("a.json"), Some(vec![1]), "falls back to the backup");
        s.save("a.json", &vec![3u8]).unwrap();
        fs::write(dir.join("a.json"), b"").unwrap();
        assert_eq!(s.load::<Vec<u8>>("a.json"), Some(vec![1]), "a corrupt file never replaced the backup");
        s.remove("a.json");
        assert_eq!(s.load::<Vec<u8>>("a.json"), None);
        fs::remove_dir_all(dir).unwrap();
    }
}
