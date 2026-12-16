//! ImportProgressManager: tracks running import jobs (for cancellation) and holds prepared
//! previews until the user confirms, with bounded memory.

use std::collections::HashMap;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use super::error::{ImportError, ImportErrorCode, ImportResult};
use super::http::CancelToken;
use super::model::{ImportStats, ImportedPlaylist, ImportedTrack};

const MAX_RUNNING: usize = 3;
const MAX_PREPARED: usize = 4;
const PREPARED_TTL: Duration = Duration::from_secs(15 * 60);

/// A fetched, normalised playlist waiting for the user's confirmation.
#[derive(Debug, Clone)]
pub struct PreparedImport {
    pub playlist: ImportedPlaylist,
    pub tracks: Vec<ImportedTrack>,
    pub stats: ImportStats,
}

enum JobState {
    Running(CancelToken),
    Prepared(Box<PreparedImport>),
}

struct JobEntry {
    state: JobState,
    updated: Instant,
    /// Insertion order (eviction must not depend on clock resolution).
    seq: u64,
}

#[derive(Default)]
pub struct ImportJobs {
    jobs: Mutex<HashMap<String, JobEntry>>,
    seq: std::sync::atomic::AtomicU64,
}

/// Job ids come from the frontend; keep them short and boring.
pub fn validate_job_id(id: &str) -> ImportResult<()> {
    if (8..=64).contains(&id.len()) && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
        Ok(())
    } else {
        Err(ImportError::new(ImportErrorCode::JobNotFound, "Invalid import job id"))
    }
}

impl ImportJobs {
    fn lock(&self) -> ImportResult<std::sync::MutexGuard<'_, HashMap<String, JobEntry>>> {
        self.jobs
            .lock()
            .map_err(|_| ImportError::new(ImportErrorCode::Storage, "Import job registry is unavailable"))
    }

    fn prune(map: &mut HashMap<String, JobEntry>) {
        map.retain(|_, e| match e.state {
            JobState::Running(_) => true,
            JobState::Prepared(_) => e.updated.elapsed() < PREPARED_TTL,
        });
        let mut prepared: Vec<(String, u64)> = map
            .iter()
            .filter(|(_, e)| matches!(e.state, JobState::Prepared(_)))
            .map(|(k, e)| (k.clone(), e.seq))
            .collect();
        if prepared.len() > MAX_PREPARED {
            prepared.sort_by_key(|(_, t)| *t);
            for (k, _) in prepared.iter().take(prepared.len() - MAX_PREPARED) {
                map.remove(k);
            }
        }
    }

    fn next_seq(&self) -> u64 {
        self.seq.fetch_add(1, std::sync::atomic::Ordering::Relaxed)
    }

    pub fn start(&self, job_id: &str) -> ImportResult<CancelToken> {
        validate_job_id(job_id)?;
        let mut map = self.lock()?;
        Self::prune(&mut map);
        if map.contains_key(job_id) {
            return Err(ImportError::new(ImportErrorCode::JobNotFound, "This import job id is already in use"));
        }
        let running = map.values().filter(|e| matches!(e.state, JobState::Running(_))).count();
        if running >= MAX_RUNNING {
            return Err(ImportError::new(
                ImportErrorCode::RateLimited,
                "Too many imports are running. Wait for one to finish.",
            ));
        }
        let token = CancelToken::new();
        map.insert(
            job_id.to_string(),
            JobEntry {
                state: JobState::Running(token.clone()),
                updated: Instant::now(),
                seq: self.next_seq(),
            },
        );
        Ok(token)
    }

    pub fn finish(&self, job_id: &str, prepared: Option<PreparedImport>) {
        if let Ok(mut map) = self.lock() {
            match prepared {
                Some(p) => {
                    map.insert(
                        job_id.to_string(),
                        JobEntry {
                            state: JobState::Prepared(Box::new(p)),
                            updated: Instant::now(),
                            seq: self.next_seq(),
                        },
                    );
                }
                None => {
                    map.remove(job_id);
                }
            }
            Self::prune(&mut map);
        }
    }

    /// Cancels a running job or discards a prepared preview. Returns whether anything matched.
    pub fn cancel(&self, job_id: &str) -> bool {
        let Ok(mut map) = self.lock() else {
            return false;
        };
        match map.get(job_id).map(|e| &e.state) {
            Some(JobState::Running(token)) => {
                token.cancel();
                true
            }
            Some(JobState::Prepared(_)) => {
                map.remove(job_id);
                true
            }
            None => false,
        }
    }

    pub fn take_prepared(&self, job_id: &str) -> ImportResult<PreparedImport> {
        validate_job_id(job_id)?;
        let mut map = self.lock()?;
        Self::prune(&mut map);
        match map.remove(job_id) {
            Some(JobEntry {
                state: JobState::Prepared(p),
                ..
            }) => Ok(*p),
            Some(entry) => {
                map.insert(job_id.to_string(), entry);
                Err(ImportError::new(ImportErrorCode::JobNotFound, "This import is still loading"))
            }
            None => Err(ImportError::new(
                ImportErrorCode::JobNotFound,
                "This preview expired. Load the playlist again.",
            )),
        }
    }

    /// Puts a preview back (e.g. when saving failed) so the user can retry without refetching.
    pub fn restore(&self, job_id: &str, prepared: PreparedImport) {
        self.finish(job_id, Some(prepared));
    }

    #[cfg(test)]
    pub fn len(&self) -> usize {
        self.jobs.lock().unwrap().len()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::services::music_import::model::ProviderKind;

    fn prepared() -> PreparedImport {
        PreparedImport {
            playlist: ImportedPlaylist {
                id: "p".into(),
                provider: ProviderKind::Youtube,
                provider_resource_id: "PL".into(),
                source_url: String::new(),
                title: String::new(),
                description: None,
                artwork_url: None,
                owner: None,
                total_tracks: 0,
                available_tracks: 0,
                imported_at: String::new(),
                last_synced_at: String::new(),
            },
            tracks: vec![],
            stats: ImportStats::default(),
        }
    }

    #[test]
    fn lifecycle_cancel_and_take() {
        let jobs = ImportJobs::default();
        let token = jobs.start("job-00000001").unwrap();
        assert!(jobs.start("job-00000001").is_err(), "duplicate ids are rejected");
        assert!(jobs.cancel("job-00000001"));
        assert!(token.is_cancelled());
        jobs.finish("job-00000001", None);
        assert_eq!(jobs.len(), 0);

        jobs.start("job-00000002").unwrap();
        assert_eq!(jobs.take_prepared("job-00000002").unwrap_err().code, ImportErrorCode::JobNotFound);
        jobs.finish("job-00000002", Some(prepared()));
        assert!(jobs.take_prepared("job-00000002").is_ok());
        assert!(jobs.take_prepared("job-00000002").is_err(), "a preview can be committed once");
    }

    #[test]
    fn bounds_running_and_prepared_jobs() {
        let jobs = ImportJobs::default();
        for i in 0..3 {
            jobs.start(&format!("running-{i:04}")).unwrap();
        }
        assert_eq!(jobs.start("running-9999").unwrap_err().code, ImportErrorCode::RateLimited);
        for i in 0..3 {
            jobs.finish(&format!("running-{i:04}"), None);
        }
        for i in 0..6 {
            jobs.start(&format!("prepared-{i:04}")).unwrap();
            jobs.finish(&format!("prepared-{i:04}"), Some(prepared()));
        }
        assert_eq!(jobs.len(), MAX_PREPARED);
        assert!(jobs.take_prepared("prepared-0000").is_err(), "oldest previews are evicted");
        assert!(jobs.take_prepared("prepared-0005").is_ok());
    }

    #[test]
    fn rejects_bad_job_ids() {
        let jobs = ImportJobs::default();
        assert!(jobs.start("short").is_err());
        assert!(jobs.start("../../etc/passwd-xx").is_err());
    }
}
