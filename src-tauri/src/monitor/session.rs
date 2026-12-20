//! One slot per host for the lifetime of the app, including window reopens.
use super::HOSTS;
use std::{
    collections::HashMap,
    sync::{Arc, LazyLock, Mutex, MutexGuard},
};
use zeroize::Zeroizing;

type Token = Arc<Zeroizing<String>>;
type Access = Result<Token, String>;

#[derive(Default)]
pub(super) struct Slot(Mutex<Option<Access>>);

pub(super) fn slot(host: &str) -> &'static Slot {
    static SLOTS: LazyLock<HashMap<&str, Slot>> =
        LazyLock::new(|| HOSTS.map(|host| (host, Slot::default())).into());
    // Callers have already validated the name with host_id or iterated HOSTS.
    &SLOTS[host]
}

impl Slot {
    fn lock(&self) -> Result<MutexGuard<'_, Option<Access>>, String> {
        self.0
            .lock()
            .map_err(|_| "Accesso al server non disponibile.".into())
    }

    // Serialize Keychain operations for this host only. No lock is held during HTTPS.
    pub(super) fn read(
        &self,
        retry: bool,
        load: impl FnOnce() -> Result<Zeroizing<String>, String>,
    ) -> Access {
        let mut current = self.lock()?;
        if let Some(result) = current.as_ref() {
            // A denied prompt must not be repeated by focus, Live or release tracking.
            if result.is_ok() || !retry {
                return result.clone();
            }
        }
        let result = load().map(Arc::new);
        *current = Some(result.clone());
        result
    }

    pub(super) fn update(
        &self,
        persist: impl FnOnce() -> Result<Option<Zeroizing<String>>, String>,
    ) -> Result<(), String> {
        let mut current = self.lock()?;
        *current = persist()?.map(|value| Ok(Arc::new(value)));
        Ok(())
    }

    // An entry removed outside the app must invalidate the session too.
    pub(super) fn configured(
        &self,
        check: impl FnOnce() -> Result<bool, String>,
    ) -> Result<bool, String> {
        let mut current = self.lock()?;
        let present = check()?;
        if !present {
            *current = None;
        }
        Ok(present)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        sync::atomic::{AtomicUsize, Ordering},
        thread,
    };

    fn token(value: &str) -> Zeroizing<String> {
        Zeroizing::new(value.to_owned())
    }

    #[test]
    fn concurrent_reads_share_one_lookup_even_on_manual_refresh() {
        let session = Slot::default();
        let loads = AtomicUsize::new(0);
        thread::scope(|scope| {
            for retry in &[false, true, true, false] {
                scope.spawn(|| {
                    let value = session
                        .read(*retry, || {
                            loads.fetch_add(1, Ordering::SeqCst);
                            Ok(token("sample"))
                        })
                        .unwrap();
                    assert_eq!(value.as_str(), "sample");
                });
            }
        });
        assert_eq!(loads.into_inner(), 1);
        assert!(!std::ptr::eq(slot("wn4"), slot("wn5")));
    }

    #[test]
    fn denial_is_quiet_until_an_explicit_retry_and_is_isolated_to_one_host() {
        let wn4 = Slot::default();
        let wn5 = Slot::default();
        assert!(wn4.read(false, || Err("denied".into())).is_err());
        assert!(wn4.read(false, || panic!("repeated prompt")).is_err());
        wn5.read(false, || Ok(token("other"))).unwrap();
        wn4.read(true, || Ok(token("allowed"))).unwrap();
        assert_eq!(wn4.read(true, || unreachable!()).unwrap().as_str(), "allowed");
        assert_eq!(wn5.read(false, || unreachable!()).unwrap().as_str(), "other");
    }

    #[test]
    fn writes_take_effect_only_after_persistence_and_drop_old_tokens() {
        let session = Slot::default();
        session.update(|| Ok(Some(token("previous")))).unwrap();
        let original = Arc::downgrade(&session.read(false, || unreachable!()).unwrap());
        assert!(session.update(|| Err("cancelled".into())).is_err());
        assert_eq!(
            session.read(false, || unreachable!()).unwrap().as_str(),
            "previous"
        );
        session.update(|| Ok(Some(token("new")))).unwrap();
        assert!(original.upgrade().is_none());
        assert_eq!(session.read(true, || unreachable!()).unwrap().as_str(), "new");
        session.update(|| Ok(None)).unwrap();
        assert!(session.read(false, || Err("removed".into())).is_err());
    }

    #[test]
    fn a_missing_keychain_item_or_a_new_session_cannot_reuse_a_cached_token() {
        let session = Slot::default();
        session.read(false, || Ok(token("old"))).unwrap();
        assert!(session.configured(|| Ok(true)).unwrap());
        session.read(true, || unreachable!()).unwrap();
        assert!(Slot::default().read(false, || Err("locked".into())).is_err());
        assert!(!session.configured(|| Ok(false)).unwrap());
        assert!(session.read(false, || Err("missing".into())).is_err());
    }
}
