//! Select a public certificate through p11-kit and sign with its token key.

use super::{
    CheckAuthorization,
    certificate_usage::{allows_client_signing, is_ca_certificate},
    ecdsa_der,
};
use cryptoki::{
    context::{CInitializeArgs, CInitializeFlags, Pkcs11},
    error::{Error as TokenError, RvError},
    mechanism::{
        Mechanism, MechanismType,
        rsa::{PkcsMgfType, PkcsPssParams},
    },
    object::{Attribute, AttributeType, CertificateType, ObjectClass, ObjectHandle},
    session::{Session, SessionState, UserType},
    slot::{Slot, TokenInfo},
    types::RawAuthPin,
};
use ring::{digest, signature};
use rustls::{
    Error, SignatureAlgorithm, SignatureScheme,
    pki_types::CertificateDer,
    sign::{CertifiedKey, Signer, SigningKey},
};
use secret_service::{EncryptionType, SecretService};
use serial_workbench_core::{HostError, HostResult, MAX_CA_CERTIFICATE_BYTES};
use std::{
    collections::HashSet,
    fmt,
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
    },
    time::{Duration, SystemTime},
};
use tokio::{runtime::Handle, time::timeout};
use x509_cert::{
    Certificate, SubjectPublicKeyInfo,
    der::{Decode, asn1::ObjectIdentifier},
    ext::pkix::{AuthorityKeyIdentifier, SubjectKeyIdentifier},
};

const EC_PUBLIC_KEY: ObjectIdentifier = ObjectIdentifier::new_unwrap("1.2.840.10045.2.1");
const P256: ObjectIdentifier = ObjectIdentifier::new_unwrap("1.2.840.10045.3.1.7");
const P384: ObjectIdentifier = ObjectIdentifier::new_unwrap("1.3.132.0.34");
const RSA_ENCRYPTION: ObjectIdentifier = ObjectIdentifier::new_unwrap("1.2.840.113549.1.1.1");
const MAX_CHAIN: usize = 8;
const KEYRING_WAIT: Duration = Duration::from_secs(2);

pub(super) fn client_identity(
    fingerprint: &[u8; 32],
    authorize: CheckAuthorization,
    runtime: &Handle,
) -> HostResult<(CertifiedKey, Arc<AtomicBool>)> {
    authorize()?;
    let provider = system_proxy()?;
    let slots = provider.get_slots_with_token().map_err(|_| unavailable())?;
    for slot in slots {
        authorize()?;
        let Ok(session) = provider.open_ro_session(slot) else {
            continue;
        };
        let Some(SlotCertificates { id, leaf, issuers }) =
            read_slot(&session, fingerprint, &authorize)?
        else {
            continue;
        };
        if !allows_client_signing(&leaf, SystemTime::now().into()) {
            return Err(unavailable());
        }
        let certificate = Certificate::from_der(&leaf).map_err(|_| unavailable())?;
        let spki = certificate.tbs_certificate().subject_public_key_info();
        let public_key = spki.subject_public_key.as_bytes().ok_or_else(unavailable)?;
        let Ok((algorithm, schemes)) = token_schemes(&provider, slot, spki) else {
            continue;
        };
        let chain = certificate_chain(leaf, &certificate, issuers)?;
        let token = provider.get_token_info(slot).map_err(|_| unavailable())?;
        let credential = if !token.login_required() || authenticated(&session) {
            None
        } else if token.protected_authentication_path() {
            Some(Credential::Provider)
        } else {
            authorize()?;
            let pin = runtime
                .block_on(async { timeout(KEYRING_WAIT, read_pin(&token, fingerprint)).await })
                .ok()
                .flatten();
            authorize()?;
            if authenticated(&session) {
                None
            } else {
                Some(Credential::Pin(pin.ok_or_else(unavailable)?))
            }
        };
        authorize()?;
        let signed = Arc::new(AtomicBool::new(false));
        let key = TokenSigningKey {
            signing: Arc::new(Mutex::new(Some(TokenSigningSession {
                provider,
                slot,
                token,
                session,
                id,
                credential,
            }))),
            public_key: Arc::from(public_key),
            authorize,
            signed: signed.clone(),
            algorithm,
            schemes,
        };
        return Ok((CertifiedKey::new(chain, Arc::new(key)), signed));
    }
    Err(unavailable())
}

fn system_proxy() -> HostResult<Pkcs11> {
    static PROXY: Mutex<Option<Pkcs11>> = Mutex::new(None);
    let mut proxy = PROXY.lock().map_err(|_| unavailable())?;
    if let Some(proxy) = proxy.as_ref() {
        return Ok(proxy.clone());
    }
    let multiarch = format!(
        "/usr/lib/{}-linux-gnu/p11-kit-proxy.so",
        std::env::consts::ARCH
    );
    for path in [
        multiarch.as_str(),
        "/usr/lib64/p11-kit-proxy.so",
        "/usr/lib/p11-kit-proxy.so",
    ] {
        if let Ok(loaded) = Pkcs11::new(path) {
            loaded
                .initialize(CInitializeArgs::new(CInitializeFlags::OS_LOCKING_OK))
                .map_err(|_| unavailable())?;
            *proxy = Some(loaded.clone());
            return Ok(loaded);
        }
    }
    Err(unavailable())
}

struct SlotCertificates {
    id: Vec<u8>,
    leaf: Vec<u8>,
    issuers: HashSet<Vec<u8>>,
}

fn read_slot(
    session: &Session,
    fingerprint: &[u8; 32],
    authorize: &CheckAuthorization,
) -> HostResult<Option<SlotCertificates>> {
    let objects = match session.iter_objects(&[
        Attribute::Class(ObjectClass::CERTIFICATE),
        Attribute::CertificateType(CertificateType::X_509),
        Attribute::Token(true),
    ]) {
        Ok(objects) => objects,
        Err(_) => return Ok(None),
    };
    let mut selected: Option<(Vec<u8>, Vec<u8>)> = None;
    let mut issuers = HashSet::new();
    for object in objects {
        authorize()?;
        let Ok(object) = object else {
            return Ok(None);
        };
        let Ok(attributes) =
            session.get_attributes(object, &[AttributeType::Id, AttributeType::Value])
        else {
            continue;
        };
        let mut id = Vec::new();
        let mut der = Vec::new();
        for attribute in attributes {
            match attribute {
                Attribute::Id(value) => id = value,
                Attribute::Value(value) => der = value,
                _ => {}
            }
        }
        if der.is_empty() || der.len() as u64 > MAX_CA_CERTIFICATE_BYTES {
            continue;
        }
        if digest::digest(&digest::SHA256, &der).as_ref() == fingerprint && !id.is_empty() {
            if selected.as_ref().is_some_and(|(prior, _)| prior != &id) {
                return Err(unavailable());
            }
            selected = Some((id, der));
        } else if is_ca_certificate(&der) {
            issuers.insert(der);
        }
    }
    Ok(selected.map(|(id, leaf)| SlotCertificates { id, leaf, issuers }))
}

fn certificate_chain(
    leaf_der: Vec<u8>,
    leaf: &Certificate,
    candidates: HashSet<Vec<u8>>,
) -> HostResult<Vec<CertificateDer<'static>>> {
    let candidates: Vec<_> = candidates
        .into_iter()
        .filter_map(|der| Certificate::from_der(&der).ok().map(|cert| (der, cert)))
        .collect();
    let mut chain = vec![CertificateDer::from(leaf_der)];
    let mut child = leaf.tbs_certificate();
    while child.issuer() != child.subject() {
        let authority = child
            .get_extension::<AuthorityKeyIdentifier>()
            .map_err(|_| unavailable())?;
        let key_id = authority
            .as_ref()
            .and_then(|(_, aki)| aki.key_identifier.as_ref());
        let mut parents = candidates.iter().filter(|(_, cert)| {
            let parent = cert.tbs_certificate();
            parent.subject() == child.issuer()
                && key_id.is_none_or(|key_id| {
                    parent
                        .get_extension::<SubjectKeyIdentifier>()
                        .is_ok_and(|extension| extension.is_some_and(|(_, ski)| &ski.0 == key_id))
                })
        });
        let Some((der, parent)) = parents.next() else {
            break;
        };
        if parents.next().is_some()
            || chain.len() >= MAX_CHAIN
            || chain.iter().any(|cert| cert.as_ref() == der)
        {
            return Err(unavailable());
        }
        child = parent.tbs_certificate();
        if child.subject() != child.issuer() {
            chain.push(CertificateDer::from(der.clone()));
        }
    }
    Ok(chain)
}

fn token_schemes(
    provider: &Pkcs11,
    slot: Slot,
    spki: &SubjectPublicKeyInfo,
) -> HostResult<(SignatureAlgorithm, &'static [SignatureScheme])> {
    use SignatureScheme::*;
    let oid = spki.algorithm.oid;
    let (algorithm, mechanism, schemes): (_, _, &[_]) = if oid == RSA_ENCRYPTION {
        (
            SignatureAlgorithm::RSA,
            MechanismType::RSA_PKCS_PSS,
            &[RSA_PSS_SHA256, RSA_PSS_SHA384, RSA_PSS_SHA512],
        )
    } else if oid == EC_PUBLIC_KEY {
        let curve = spki
            .algorithm
            .parameters
            .as_ref()
            .ok_or_else(unavailable)?
            .decode_as::<ObjectIdentifier>()
            .map_err(|_| unavailable())?;
        let schemes: &[_] = match curve {
            P256 => &[ECDSA_NISTP256_SHA256],
            P384 => &[ECDSA_NISTP384_SHA384],
            _ => return Err(unavailable()),
        };
        (SignatureAlgorithm::ECDSA, MechanismType::ECDSA, schemes)
    } else {
        return Err(unavailable());
    };
    if !provider
        .get_mechanism_info(slot, mechanism)
        .is_ok_and(|info| info.sign())
    {
        return Err(unavailable());
    }
    Ok((algorithm, schemes))
}

async fn read_pin(token: &TokenInfo, fingerprint: &[u8; 32]) -> Option<RawAuthPin> {
    if token.serial_number().is_empty() {
        return None;
    }
    let fingerprint = fingerprint
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect::<String>();
    let service = SecretService::connect(EncryptionType::Dh).await.ok()?;
    let matches = service
        .search_items(
            [
                ("application", "serial-workbench"),
                ("purpose", "pkcs11-pin"),
                ("certificate-sha256", fingerprint.as_str()),
                ("token-manufacturer", token.manufacturer_id()),
                ("token-model", token.model()),
                ("token-serial", token.serial_number()),
            ]
            .into(),
        )
        .await
        .ok()?;
    let [item] = matches.unlocked.as_slice() else {
        return None;
    };
    if !matches.locked.is_empty() {
        return None;
    }
    let pin = item.get_secret().await.ok()?;
    Some(RawAuthPin::new(Box::new(pin)))
}

enum Credential {
    Provider,
    Pin(RawAuthPin),
}

struct TokenSigningSession {
    provider: Pkcs11,
    slot: Slot,
    token: TokenInfo,
    session: Session,
    id: Vec<u8>,
    credential: Option<Credential>,
}

impl TokenSigningSession {
    fn login(&mut self, authorize: &CheckAuthorization) -> Result<(), Error> {
        let Some(credential) = self.credential.take() else {
            return Ok(());
        };
        authorize().map_err(|_| signing_failed())?;
        let result = match credential {
            Credential::Provider => {
                if authenticated(&self.session) {
                    return Ok(());
                }
                self.session.login(UserType::User, None)
            }
            Credential::Pin(pin) => {
                // C_Login affects every session on this token. Check its state
                // and PIN retry flags while serializing application PIN attempts.
                static LOGIN: Mutex<()> = Mutex::new(());
                let _login = LOGIN.lock().map_err(|_| signing_failed())?;
                if authenticated(&self.session) {
                    return Ok(());
                }
                let token = self
                    .provider
                    .get_token_info(self.slot)
                    .map_err(|_| signing_failed())?;
                if token.user_pin_locked()
                    || token.user_pin_final_try()
                    || token.user_pin_count_low()
                    || token.serial_number() != self.token.serial_number()
                    || token.manufacturer_id() != self.token.manufacturer_id()
                    || token.model() != self.token.model()
                {
                    return Err(signing_failed());
                }
                authorize().map_err(|_| signing_failed())?;
                self.session.login_with_raw(UserType::User, &pin)
            }
        };
        match result {
            Ok(()) | Err(TokenError::Pkcs11(RvError::UserAlreadyLoggedIn, _)) => Ok(()),
            Err(_) => Err(signing_failed()),
        }
    }

    fn key(&self, public: &[u8]) -> Result<ObjectHandle, Error> {
        let objects = self
            .session
            .find_objects(&[
                Attribute::Class(ObjectClass::PRIVATE_KEY),
                Attribute::Id(self.id.clone()),
                Attribute::Token(true),
                Attribute::Sign(true),
            ])
            .map_err(|_| signing_failed())?;
        let [key] = objects.as_slice() else {
            return Err(signing_failed());
        };
        let attributes = self
            .session
            .get_attributes(*key, &[AttributeType::PublicKeyInfo])
            .map_err(|_| signing_failed())?;
        for attribute in attributes {
            if let Attribute::PublicKeyInfo(info) = attribute
                && !info.is_empty()
                && !SubjectPublicKeyInfo::from_der(&info)
                    .is_ok_and(|spki| spki.subject_public_key.as_bytes() == Some(public))
            {
                return Err(signing_failed());
            }
        }
        Ok(*key)
    }
}

fn authenticated(session: &Session) -> bool {
    session
        .get_session_info()
        .is_ok_and(|info| info.session_state() == SessionState::RoUser)
}

struct TokenSigningKey {
    signing: Arc<Mutex<Option<TokenSigningSession>>>,
    public_key: Arc<[u8]>,
    authorize: CheckAuthorization,
    signed: Arc<AtomicBool>,
    algorithm: SignatureAlgorithm,
    schemes: &'static [SignatureScheme],
}

impl fmt::Debug for TokenSigningKey {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("TokenSigningKey")
    }
}

impl SigningKey for TokenSigningKey {
    fn choose_scheme(&self, offered: &[SignatureScheme]) -> Option<Box<dyn Signer>> {
        let scheme = self
            .schemes
            .iter()
            .copied()
            .find(|scheme| offered.contains(scheme))?;
        Some(Box::new(TokenSigner {
            signing: self.signing.clone(),
            public_key: self.public_key.clone(),
            authorize: self.authorize.clone(),
            signed: self.signed.clone(),
            scheme,
        }))
    }

    fn algorithm(&self) -> SignatureAlgorithm {
        self.algorithm
    }
}

struct TokenSigner {
    signing: Arc<Mutex<Option<TokenSigningSession>>>,
    public_key: Arc<[u8]>,
    authorize: CheckAuthorization,
    signed: Arc<AtomicBool>,
    scheme: SignatureScheme,
}

impl fmt::Debug for TokenSigner {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("TokenSigner")
            .field("scheme", &self.scheme)
            .finish()
    }
}

impl Signer for TokenSigner {
    fn sign(&self, message: &[u8]) -> Result<Vec<u8>, Error> {
        let mut signing = self
            .signing
            .lock()
            .map_err(|_| signing_failed())?
            .take()
            .ok_or_else(signing_failed)?;
        (self.authorize)().map_err(|_| signing_failed())?;
        signing.login(&self.authorize)?;
        (self.authorize)().map_err(|_| signing_failed())?;
        let key = signing.key(&self.public_key)?;
        let SignatureParameters {
            hash,
            mechanism,
            verify,
        } = signature_parameters(self.scheme)?;
        let digest = digest::digest(hash, message);
        (self.authorize)().map_err(|_| signing_failed())?;
        let signature = signing
            .session
            .sign(&mechanism, key, digest.as_ref())
            .map_err(|_| signing_failed())?;
        // The last token session ends its login. Avoid logging out a token
        // explicitly because that would invalidate other opens on the token.
        drop(signing);
        let signature = if matches!(mechanism, Mechanism::Ecdsa) {
            ecdsa_der(&signature, digest.as_ref().len()).ok_or_else(signing_failed)?
        } else {
            signature
        };
        signature::UnparsedPublicKey::new(verify, &*self.public_key)
            .verify(message, &signature)
            .map_err(|_| signing_failed())?;
        (self.authorize)().map_err(|_| signing_failed())?;
        self.signed.store(true, Ordering::Release);
        Ok(signature)
    }

    fn scheme(&self) -> SignatureScheme {
        self.scheme
    }
}

struct SignatureParameters {
    hash: &'static digest::Algorithm,
    mechanism: Mechanism<'static>,
    verify: &'static dyn signature::VerificationAlgorithm,
}

fn signature_parameters(scheme: SignatureScheme) -> Result<SignatureParameters, Error> {
    use SignatureScheme::*;
    let rsa_pss = |hash_alg, mgf, s_len| {
        Mechanism::RsaPkcsPss(PkcsPssParams {
            hash_alg,
            mgf,
            s_len,
        })
    };
    let (hash, mechanism, verify): (_, _, &dyn signature::VerificationAlgorithm) = match scheme {
        ECDSA_NISTP256_SHA256 => (
            &digest::SHA256,
            Mechanism::Ecdsa,
            &signature::ECDSA_P256_SHA256_ASN1,
        ),
        ECDSA_NISTP384_SHA384 => (
            &digest::SHA384,
            Mechanism::Ecdsa,
            &signature::ECDSA_P384_SHA384_ASN1,
        ),
        RSA_PSS_SHA256 => (
            &digest::SHA256,
            rsa_pss(MechanismType::SHA256, PkcsMgfType::MGF1_SHA256, 32.into()),
            &signature::RSA_PSS_2048_8192_SHA256,
        ),
        RSA_PSS_SHA384 => (
            &digest::SHA384,
            rsa_pss(MechanismType::SHA384, PkcsMgfType::MGF1_SHA384, 48.into()),
            &signature::RSA_PSS_2048_8192_SHA384,
        ),
        RSA_PSS_SHA512 => (
            &digest::SHA512,
            rsa_pss(MechanismType::SHA512, PkcsMgfType::MGF1_SHA512, 64.into()),
            &signature::RSA_PSS_2048_8192_SHA512,
        ),
        _ => return Err(signing_failed()),
    };
    Ok(SignatureParameters {
        hash,
        mechanism,
        verify,
    })
}

fn unavailable() -> HostError {
    HostError::new(
        "TLS_CLIENT_IDENTITY_UNAVAILABLE",
        "Linux client certificate or signing key is unavailable",
    )
}

fn signing_failed() -> Error {
    Error::General("Linux TLS client signature unavailable".into())
}
