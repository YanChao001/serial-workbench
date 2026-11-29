//! Use a file-based Keychain identity without retrieving private key bytes.

use super::{CheckAuthorization, certificate_usage::allows_client_signing};
use core_foundation::{
    base::{CFType, TCFType},
    dictionary::CFDictionary,
    number::CFNumber,
    string::CFString,
};
use rustls::{
    Error, SignatureAlgorithm, SignatureScheme,
    pki_types::CertificateDer,
    sign::{CertifiedKey, Signer, SigningKey},
};
use security_framework::{
    certificate::SecCertificate,
    item::{ItemClass, ItemSearchOptions, Limit, Reference, SearchResult},
    key::{Algorithm, SecKey},
    policy::SecPolicy,
    trust::SecTrust,
};
use security_framework_sys::{
    item::{
        kSecAttrKeySizeInBits, kSecAttrKeyType, kSecAttrKeyTypeECSECPrimeRandom, kSecAttrKeyTypeRSA,
    },
    key::{SecKeyIsAlgorithmSupported, kSecKeyOperationTypeSign},
    keychain::SecKeychainSetUserInteractionAllowed,
};
use serial_workbench_core::{HostError, HostResult};
use sha2::{Digest, Sha256};
use std::{
    fmt,
    sync::{
        Arc, Mutex, OnceLock,
        atomic::{AtomicBool, Ordering},
    },
    time::SystemTime,
};

pub(super) fn client_identity(
    fingerprint: &[u8; 32],
    authorize: CheckAuthorization,
) -> HostResult<(CertifiedKey, Arc<AtomicBool>)> {
    authorize()?;
    disable_keychain_interaction()?;
    let identities = ItemSearchOptions::new()
        .class(ItemClass::identity())
        .load_refs(true)
        .limit(Limit::All)
        .search()
        .map_err(|_| unavailable())?;
    let now = SystemTime::now().into();
    for result in identities {
        authorize()?;
        let SearchResult::Ref(Reference::Identity(identity)) = result else {
            continue;
        };
        let Ok(certificate) = identity.certificate() else {
            continue;
        };
        let der = certificate.to_der();
        let digest: [u8; 32] = Sha256::digest(&der).into();
        if &digest != fingerprint || !allows_client_signing(&der, now) {
            continue;
        }
        let chain = local_chain(&certificate)?;
        authorize()?;
        let Ok(key) = identity.private_key() else {
            continue;
        };
        let Ok((algorithm, schemes)) = signature_schemes(&key) else {
            continue;
        };
        authorize()?;
        let signed = Arc::new(AtomicBool::new(false));
        let signing_key = KeychainSigningKey {
            key: Arc::new(Mutex::new(Some(key))),
            authorize,
            signed: signed.clone(),
            algorithm,
            schemes,
        };
        return Ok((CertifiedKey::new(chain, Arc::new(signing_key)), signed));
    }
    Err(unavailable())
}

fn disable_keychain_interaction() -> HostResult<()> {
    // This process is the standalone Host. Keep the setting off for its lifetime
    // so concurrent opens cannot restore it during another handshake.
    static STATUS: OnceLock<i32> = OnceLock::new();
    // SAFETY: The Security.framework API takes a Boolean and no references.
    let status = *STATUS.get_or_init(|| unsafe { SecKeychainSetUserInteractionAllowed(0) });
    if status == 0 {
        Ok(())
    } else {
        Err(unavailable())
    }
}

fn local_chain(certificate: &SecCertificate) -> HostResult<Vec<CertificateDer<'static>>> {
    let mut trust = SecTrust::create_with_certificates(
        std::slice::from_ref(certificate),
        &[SecPolicy::create_x509()],
    )
    .map_err(|_| unavailable())?;
    trust
        .set_network_fetch_allowed(false)
        .map_err(|_| unavailable())?;
    // The WSS peer can trust a different client CA. Evaluation discovers
    // available issuers even when the local machine does not trust that CA.
    let _ = trust.evaluate_with_error();
    let mut chain = trust.chain();
    if chain.first() != Some(certificate) {
        return Err(unavailable());
    }
    if chain.len() > 1
        && chain
            .last()
            .is_some_and(|last| last.issuer() == last.subject())
    {
        chain.pop();
    }
    Ok(chain
        .into_iter()
        .map(|certificate| CertificateDer::from(certificate.to_der()))
        .collect())
}

type Schemes = Vec<(SignatureScheme, Algorithm)>;

fn signature_schemes(key: &SecKey) -> HostResult<(SignatureAlgorithm, Schemes)> {
    use Algorithm::{
        ECDSASignatureMessageX962SHA256, ECDSASignatureMessageX962SHA384,
        ECDSASignatureMessageX962SHA512, RSASignatureMessagePSSSHA256,
        RSASignatureMessagePSSSHA384, RSASignatureMessagePSSSHA512,
    };
    use SignatureScheme::{
        ECDSA_NISTP256_SHA256, ECDSA_NISTP384_SHA384, ECDSA_NISTP521_SHA512, RSA_PSS_SHA256,
        RSA_PSS_SHA384, RSA_PSS_SHA512,
    };

    let attributes = key.attributes();
    // SAFETY: Security.framework provides these immutable CFString constants.
    let (kind, size, rsa, ec) = unsafe {
        (
            kSecAttrKeyType,
            kSecAttrKeySizeInBits,
            kSecAttrKeyTypeRSA,
            kSecAttrKeyTypeECSECPrimeRandom,
        )
    };
    let kind = attribute(&attributes, kind.cast())
        .and_then(|value| value.downcast_into::<CFString>())
        .ok_or_else(unavailable)?;
    // SAFETY: The two key type values are valid CFStrings for the process lifetime.
    let (rsa, ec) = unsafe {
        (
            CFString::wrap_under_get_rule(rsa),
            CFString::wrap_under_get_rule(ec),
        )
    };
    let (algorithm, mut schemes) = if kind == rsa {
        (
            SignatureAlgorithm::RSA,
            vec![
                (RSA_PSS_SHA256, RSASignatureMessagePSSSHA256),
                (RSA_PSS_SHA384, RSASignatureMessagePSSSHA384),
                (RSA_PSS_SHA512, RSASignatureMessagePSSSHA512),
            ],
        )
    } else if kind == ec {
        let size = attribute(&attributes, size.cast())
            .and_then(|value| value.downcast_into::<CFNumber>())
            .and_then(|number| number.to_i32());
        let scheme = match size {
            Some(256) => (ECDSA_NISTP256_SHA256, ECDSASignatureMessageX962SHA256),
            Some(384) => (ECDSA_NISTP384_SHA384, ECDSASignatureMessageX962SHA384),
            Some(521) => (ECDSA_NISTP521_SHA512, ECDSASignatureMessageX962SHA512),
            _ => return Err(unavailable()),
        };
        (SignatureAlgorithm::ECDSA, vec![scheme])
    } else {
        return Err(unavailable());
    };
    // SAFETY: The key and the algorithm references are valid for each call.
    schemes.retain(|(_, algorithm)| unsafe {
        SecKeyIsAlgorithmSupported(
            key.as_concrete_TypeRef(),
            kSecKeyOperationTypeSign,
            (*algorithm).into(),
        ) != 0
    });
    if schemes.is_empty() {
        return Err(unavailable());
    }
    Ok((algorithm, schemes))
}

fn attribute(attributes: &CFDictionary, name: *const std::ffi::c_void) -> Option<CFType> {
    let value = attributes.find(name)?;
    // SAFETY: SecKeyCopyAttributes returns a dictionary of CF objects.
    Some(unsafe { CFType::wrap_under_get_rule(*value) })
}

struct KeychainSigningKey {
    key: Arc<Mutex<Option<SecKey>>>,
    authorize: CheckAuthorization,
    signed: Arc<AtomicBool>,
    algorithm: SignatureAlgorithm,
    schemes: Schemes,
}

impl fmt::Debug for KeychainSigningKey {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("KeychainSigningKey")
    }
}

impl SigningKey for KeychainSigningKey {
    fn choose_scheme(&self, offered: &[SignatureScheme]) -> Option<Box<dyn Signer>> {
        let (scheme, algorithm) = self
            .schemes
            .iter()
            .copied()
            .find(|(scheme, _)| offered.contains(scheme))?;
        Some(Box::new(KeychainSigner {
            key: self.key.clone(),
            authorize: self.authorize.clone(),
            signed: self.signed.clone(),
            scheme,
            algorithm,
        }))
    }

    fn algorithm(&self) -> SignatureAlgorithm {
        self.algorithm
    }
}

struct KeychainSigner {
    key: Arc<Mutex<Option<SecKey>>>,
    authorize: CheckAuthorization,
    signed: Arc<AtomicBool>,
    scheme: SignatureScheme,
    algorithm: Algorithm,
}

impl fmt::Debug for KeychainSigner {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("KeychainSigner")
            .field("scheme", &self.scheme)
            .finish()
    }
}

impl Signer for KeychainSigner {
    fn sign(&self, message: &[u8]) -> Result<Vec<u8>, Error> {
        let key = self
            .key
            .lock()
            .map_err(|_| signing_failed())?
            .take()
            .ok_or_else(signing_failed)?;
        (self.authorize)().map_err(|_| signing_failed())?;
        let signature = key.create_signature(self.algorithm, message);
        drop(key);
        (self.authorize)().map_err(|_| signing_failed())?;
        let signature = signature.map_err(|_| signing_failed())?;
        self.signed.store(true, Ordering::Release);
        Ok(signature)
    }

    fn scheme(&self) -> SignatureScheme {
        self.scheme
    }
}

fn unavailable() -> HostError {
    HostError::new(
        "TLS_CLIENT_IDENTITY_UNAVAILABLE",
        "macOS client certificate or signing key is unavailable",
    )
}

fn signing_failed() -> Error {
    Error::General("macOS client identity did not sign".into())
}
