//! 当前用户证书库里的 X.509 客户端身份。私钥由 CNG 持有。
use ring::digest::{self, SHA256, SHA384, SHA512};
use rustls::{
    Error, SignatureAlgorithm, SignatureScheme,
    pki_types::CertificateDer,
    sign::{CertifiedKey, Signer, SigningKey},
};
use serial_workbench_core::{HostError, HostResult};
use std::{
    ffi::c_void,
    fmt::{self, Debug},
    mem::size_of,
    ptr::{self, NonNull},
    slice,
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
    },
};
use windows_sys::{
    Win32::Security::Cryptography::*,
    core::{PCWSTR, w},
};

pub(super) type CheckAuthorization = Arc<dyn Fn() -> HostResult<()> + Send + Sync>;

pub(in crate::device) struct CertificateStore(HCERTSTORE);

impl CertificateStore {
    pub(super) fn current_user() -> HostResult<Self> {
        // SAFETY: MY 是以 NUL 结尾的静态 UTF-16 系统证书库名。
        let store = unsafe {
            CertOpenStore(
                CERT_STORE_PROV_SYSTEM_W,
                0,
                0,
                CERT_SYSTEM_STORE_CURRENT_USER
                    | CERT_STORE_OPEN_EXISTING_FLAG
                    | CERT_STORE_READONLY_FLAG,
                w!("MY").cast(),
            )
        };
        Self::from_handle(store)
    }

    fn from_handle(store: HCERTSTORE) -> HostResult<Self> {
        if store.is_null() {
            return Err(unavailable());
        }
        Ok(Self(store))
    }

    pub(super) fn identity(
        &self,
        fingerprint: &[u8; 32],
        authorize: CheckAuthorization,
    ) -> HostResult<(CertifiedKey, Arc<AtomicBool>)> {
        authorize()?;
        let certificate = self.find(fingerprint)?;
        let chain = self.client_chain(&certificate)?;
        authorize()?;
        let key = KeyHandle::acquire(certificate)?;
        let algorithm = key.algorithm()?;
        let signed = Arc::new(AtomicBool::new(false));
        let key = CertifiedKey::new(
            chain,
            Arc::new(WindowsSigningKey {
                handle: Arc::new(Mutex::new(Some(key))),
                algorithm,
                authorize,
                signed: signed.clone(),
            }),
        );
        Ok((key, signed))
    }

    fn find(&self, fingerprint: &[u8; 32]) -> HostResult<CertificateContext> {
        let mut previous = ptr::null();
        loop {
            // SAFETY: 证书库有效。Windows 释放上一个上下文并返回新引用，
            // 枚举结束时返回空指针。
            let raw = unsafe { CertEnumCertificatesInStore(self.0, previous) };
            let context = NonNull::new(raw).ok_or_else(unavailable)?;
            // SAFETY: 上下文释放前持有对应 DER 数据。
            let bytes = unsafe { certificate_bytes(context.as_ref()) };
            if digest::digest(&SHA256, bytes).as_ref() == fingerprint {
                return Ok(CertificateContext(context));
            }
            previous = raw;
        }
    }

    fn client_chain(
        &self,
        certificate: &CertificateContext,
    ) -> HostResult<Vec<CertificateDer<'static>>> {
        let mut client_auth_oid = szOID_PKIX_KP_CLIENT_AUTH.cast_mut();
        let parameters = CERT_CHAIN_PARA {
            cbSize: size_of::<CERT_CHAIN_PARA>() as u32,
            RequestedUsage: CERT_USAGE_MATCH {
                dwType: USAGE_MATCH_TYPE_AND,
                Usage: CTL_USAGE {
                    cUsageIdentifier: 1,
                    rgpszUsageIdentifier: &mut client_auth_oid,
                },
            },
            ..Default::default()
        };
        let mut chain = ptr::null_mut();
        // SAFETY: 证书、证书库、请求参数和写入位置在调用期间有效。
        let built = unsafe {
            CertGetCertificateChain(
                ptr::null_mut(),
                certificate.0.as_ptr(),
                ptr::null(),
                self.0,
                &parameters,
                CERT_CHAIN_CACHE_ONLY_URL_RETRIEVAL
                    | CERT_CHAIN_DISABLE_AIA
                    | CERT_CHAIN_DISABLE_AUTH_ROOT_AUTO_UPDATE,
                ptr::null(),
                &mut chain,
            )
        };
        if built == 0 {
            return Err(unavailable());
        }
        let chain = CertificateChain(NonNull::new(chain).ok_or_else(unavailable)?);
        chain.client_certificates()
    }
}

impl Drop for CertificateStore {
    fn drop(&mut self) {
        // SAFETY: 证书库句柄只有一个所有者。未释放的上下文仍持有证书库。
        unsafe { CertCloseStore(self.0, 0) };
    }
}

struct CertificateContext(NonNull<CERT_CONTEXT>);

// SAFETY: 引用计数保证上下文有效，DER 不可变。密钥仅保留它的生命周期，
// CNG 句柄由互斥锁保护。
unsafe impl Send for CertificateContext {}

impl Drop for CertificateContext {
    fn drop(&mut self) {
        // SAFETY: 对象持有 Windows 返回的一个证书上下文引用。
        unsafe { CertFreeCertificateContext(self.0.as_ptr()) };
    }
}

pub(super) fn is_ca_certificate(bytes: &[u8]) -> bool {
    // SAFETY: 证书字节在调用期间有效。成功后上下文持有解析数据。
    let raw = unsafe {
        CertCreateCertificateContext(X509_ASN_ENCODING, bytes.as_ptr(), bytes.len() as u32)
    };
    let Some(raw) = NonNull::new(raw) else {
        return false;
    };
    let certificate = CertificateContext(raw);
    // SAFETY: 上下文持有证书的结构与扩展。解码固定大小的基本约束。
    unsafe {
        let info = &*certificate.0.as_ref().pCertInfo;
        let Some(extension) =
            CertFindExtension(szOID_BASIC_CONSTRAINTS2, info.cExtension, info.rgExtension).as_ref()
        else {
            return false;
        };
        let mut constraints = CERT_BASIC_CONSTRAINTS2_INFO::default();
        let mut size = size_of::<CERT_BASIC_CONSTRAINTS2_INFO>() as u32;
        CryptDecodeObjectEx(
            X509_ASN_ENCODING,
            X509_BASIC_CONSTRAINTS2,
            extension.Value.pbData,
            extension.Value.cbData,
            0,
            ptr::null(),
            ptr::from_mut(&mut constraints).cast(),
            &mut size,
        ) != 0
            && constraints.fCA != 0
    }
}

unsafe fn certificate_bytes(context: &CERT_CONTEXT) -> &[u8] {
    // SAFETY: 调用方借用 Windows 分配的有效证书上下文，DER 由该上下文持有。
    unsafe { slice::from_raw_parts(context.pbCertEncoded, context.cbCertEncoded as usize) }
}

struct CertificateChain(NonNull<CERT_CHAIN_CONTEXT>);

impl CertificateChain {
    fn client_certificates(&self) -> HostResult<Vec<CertificateDer<'static>>> {
        // SAFETY: 链上下文持有链列表、元素与证书。只读取有长度上限的主链。
        unsafe {
            let chain = self.0.as_ref();
            if chain.cChain != 1
                || chain.TrustStatus.dwErrorStatus & CERT_TRUST_IS_NOT_VALID_FOR_USAGE != 0
            {
                return Err(unavailable());
            }
            let simple = (*chain.rgpChain).as_ref().ok_or_else(unavailable)?;
            if !(1..=8).contains(&simple.cElement) {
                return Err(unavailable());
            }
            let elements = slice::from_raw_parts(simple.rgpElement, simple.cElement as usize);
            let mut certificates = Vec::with_capacity(elements.len());
            for (index, element) in elements.iter().enumerate() {
                let element = element.as_ref().ok_or_else(unavailable)?;
                let root = index + 1 == elements.len()
                    && index != 0
                    && element.TrustStatus.dwInfoStatus & CERT_TRUST_IS_SELF_SIGNED != 0;
                if !root {
                    let context = element.pCertContext.as_ref().ok_or_else(unavailable)?;
                    certificates.push(CertificateDer::from(certificate_bytes(context).to_vec()));
                }
            }
            Ok(certificates)
        }
    }
}

impl Drop for CertificateChain {
    fn drop(&mut self) {
        // SAFETY: 对象持有 CertGetCertificateChain 返回的链上下文。
        unsafe { CertFreeCertificateChain(self.0.as_ptr()) };
    }
}

struct KeyHandle {
    handle: NCRYPT_KEY_HANDLE,
    caller_frees: bool,
    _certificate: CertificateContext,
}

impl KeyHandle {
    fn acquire(certificate: CertificateContext) -> HostResult<Self> {
        let mut handle = 0;
        let mut spec = 0;
        let mut caller_frees = 0;
        // SAFETY: 证书上下文和写入位置在调用期间有效。
        // 缓存读到的句柄继续归证书上下文所有，无须重建系统密钥属性。
        let acquired = unsafe {
            CryptAcquireCertificatePrivateKey(
                certificate.0.as_ptr(),
                CRYPT_ACQUIRE_ONLY_NCRYPT_KEY_FLAG
                    | CRYPT_ACQUIRE_COMPARE_KEY_FLAG
                    | CRYPT_ACQUIRE_CACHE_FLAG
                    | CRYPT_ACQUIRE_NO_HEALING
                    | CRYPT_ACQUIRE_SILENT_FLAG,
                ptr::null(),
                &mut handle,
                &mut spec,
                &mut caller_frees,
            )
        };
        if acquired == 0 || handle == 0 {
            return Err(unavailable());
        }
        if spec != CERT_NCRYPT_KEY_SPEC {
            if caller_frees != 0 {
                // SAFETY: Windows 返回了调用方持有的旧版密钥提供方句柄。
                unsafe { CryptReleaseContext(handle, 0) };
            }
            return Err(unavailable());
        }
        Ok(Self {
            handle,
            caller_frees: caller_frees != 0,
            _certificate: certificate,
        })
    }

    fn algorithm(&self) -> HostResult<KeyAlgorithm> {
        // 有些提供方把可签名的 EC 密钥登记为 ECDH。签名仍受 CNG 的密钥用途约束。
        match self.text_property(NCRYPT_ALGORITHM_PROPERTY)?.as_str() {
            "RSA" => Ok(KeyAlgorithm::Rsa),
            "ECDSA_P256" | "ECDH_P256" => Ok(KeyAlgorithm::P256),
            "ECDSA_P384" | "ECDH_P384" => Ok(KeyAlgorithm::P384),
            "ECDSA" | "ECDH" => {
                match self.text_property(NCRYPT_ECC_CURVE_NAME_PROPERTY)?.as_str() {
                    "nistP256" => Ok(KeyAlgorithm::P256),
                    "nistP384" => Ok(KeyAlgorithm::P384),
                    _ => Err(unavailable()),
                }
            }
            _ => Err(unavailable()),
        }
    }

    fn text_property(&self, property: PCWSTR) -> HostResult<String> {
        let mut name = [0u16; 32];
        let mut bytes = 0;
        // SAFETY: 句柄及输出缓冲区在调用期间有效。
        let status = unsafe {
            NCryptGetProperty(
                self.handle,
                property,
                name.as_mut_ptr().cast(),
                size_of::<[u16; 32]>() as u32,
                &mut bytes,
                NCRYPT_SILENT_FLAG,
            )
        };
        if status != 0 || bytes < 2 || bytes % 2 != 0 || bytes as usize > size_of_val(&name) {
            return Err(unavailable());
        }
        let name = &name[..bytes as usize / 2];
        let len = name
            .iter()
            .position(|unit| *unit == 0)
            .ok_or_else(unavailable)?;
        String::from_utf16(&name[..len]).map_err(|_| unavailable())
    }

    fn sign_hash(
        &self,
        hash: &[u8],
        padding: *const c_void,
        flags: NCRYPT_FLAGS,
    ) -> Result<Vec<u8>, Error> {
        let mut len = 0;
        // SAFETY: 摘要及填充参数在两次调用期间有效。首次调用只查询签名长度。
        let status = unsafe {
            NCryptSignHash(
                self.handle,
                padding,
                hash.as_ptr(),
                hash.len() as u32,
                ptr::null_mut(),
                0,
                &mut len,
                flags | NCRYPT_SILENT_FLAG,
            )
        };
        if status != 0 || !(1..=2048).contains(&len) {
            return Err(signing_failed());
        }
        let mut signature = vec![0; len as usize];
        // SAFETY: 传入按 Windows 返回长度分配的可写缓冲区。
        let status = unsafe {
            NCryptSignHash(
                self.handle,
                padding,
                hash.as_ptr(),
                hash.len() as u32,
                signature.as_mut_ptr(),
                signature.len() as u32,
                &mut len,
                flags | NCRYPT_SILENT_FLAG,
            )
        };
        if status != 0 || len == 0 || len as usize > signature.len() {
            return Err(signing_failed());
        }
        signature.truncate(len as usize);
        Ok(signature)
    }
}

impl Drop for KeyHandle {
    fn drop(&mut self) {
        if self.caller_frees {
            // SAFETY: 该 CNG 句柄由调用方负责释放。
            unsafe { NCryptFreeObject(self.handle) };
        }
    }
}

#[derive(Clone, Copy, Debug)]
enum KeyAlgorithm {
    Rsa,
    P256,
    P384,
}

struct WindowsSigningKey {
    handle: Arc<Mutex<Option<KeyHandle>>>,
    algorithm: KeyAlgorithm,
    authorize: CheckAuthorization,
    signed: Arc<AtomicBool>,
}

impl Debug for WindowsSigningKey {
    fn fmt(&self, fmt: &mut fmt::Formatter<'_>) -> fmt::Result {
        fmt.debug_struct("WindowsSigningKey")
            .field("algorithm", &self.algorithm)
            .finish_non_exhaustive()
    }
}

impl SigningKey for WindowsSigningKey {
    fn choose_scheme(&self, offered: &[SignatureScheme]) -> Option<Box<dyn Signer>> {
        use SignatureScheme::*;
        let schemes: &[_] = match self.algorithm {
            KeyAlgorithm::Rsa => &[RSA_PSS_SHA256, RSA_PSS_SHA384, RSA_PSS_SHA512],
            KeyAlgorithm::P256 => &[ECDSA_NISTP256_SHA256],
            KeyAlgorithm::P384 => &[ECDSA_NISTP384_SHA384],
        };
        let scheme = schemes.iter().find(|scheme| offered.contains(scheme))?;
        Some(Box::new(WindowsSigner {
            scheme: *scheme,
            handle: self.handle.clone(),
            authorize: self.authorize.clone(),
            signed: self.signed.clone(),
        }))
    }

    fn algorithm(&self) -> SignatureAlgorithm {
        match self.algorithm {
            KeyAlgorithm::Rsa => SignatureAlgorithm::RSA,
            KeyAlgorithm::P256 | KeyAlgorithm::P384 => SignatureAlgorithm::ECDSA,
        }
    }
}

struct WindowsSigner {
    scheme: SignatureScheme,
    handle: Arc<Mutex<Option<KeyHandle>>>,
    authorize: CheckAuthorization,
    signed: Arc<AtomicBool>,
}

impl Debug for WindowsSigner {
    fn fmt(&self, fmt: &mut fmt::Formatter<'_>) -> fmt::Result {
        fmt.debug_struct("WindowsSigner")
            .field("scheme", &self.scheme)
            .finish_non_exhaustive()
    }
}

impl Signer for WindowsSigner {
    fn sign(&self, message: &[u8]) -> Result<Vec<u8>, Error> {
        use SignatureScheme::*;
        let (digest, digest_name) = match self.scheme {
            RSA_PSS_SHA256 | ECDSA_NISTP256_SHA256 => (&SHA256, BCRYPT_SHA256_ALGORITHM),
            RSA_PSS_SHA384 | ECDSA_NISTP384_SHA384 => (&SHA384, BCRYPT_SHA384_ALGORITHM),
            RSA_PSS_SHA512 => (&SHA512, BCRYPT_SHA512_ALGORITHM),
            _ => return Err(signing_failed()),
        };
        let hash = digest::digest(digest, message);
        let hash = hash.as_ref();
        (self.authorize)().map_err(|_| signing_failed())?;
        // 一个 TLS 握手仅能签名一次。结束签名后释放系统句柄。
        let key = self
            .handle
            .lock()
            .map_err(|_| signing_failed())?
            .take()
            .ok_or_else(signing_failed)?;
        let signature = match self.scheme {
            RSA_PSS_SHA256 | RSA_PSS_SHA384 | RSA_PSS_SHA512 => {
                let padding = BCRYPT_PSS_PADDING_INFO {
                    pszAlgId: digest_name,
                    cbSalt: hash.len() as u32,
                };
                key.sign_hash(hash, ptr::from_ref(&padding).cast(), NCRYPT_PAD_PSS_FLAG)
            }
            ECDSA_NISTP256_SHA256 | ECDSA_NISTP384_SHA384 => {
                let raw = key.sign_hash(hash, ptr::null(), 0)?;
                ecdsa_der(&raw, hash.len())
            }
            _ => Err(signing_failed()),
        }?;
        (self.authorize)().map_err(|_| signing_failed())?;
        self.signed.store(true, Ordering::Release);
        Ok(signature)
    }

    fn scheme(&self) -> SignatureScheme {
        self.scheme
    }
}

fn ecdsa_der(raw: &[u8], width: usize) -> Result<Vec<u8>, Error> {
    if raw.len() != width * 2 {
        return Err(signing_failed());
    }
    // CNG 返回定宽 r || s，TLS 使用包含两个 INTEGER 的 DER SEQUENCE。
    let mut der = vec![0x30, 0];
    for integer in raw.chunks_exact(width) {
        let start = integer
            .iter()
            .position(|byte| *byte != 0)
            .unwrap_or(width - 1);
        let value = &integer[start..];
        let pad = value[0] & 0x80 != 0;
        der.extend([0x02, (value.len() + usize::from(pad)) as u8]);
        if pad {
            der.push(0);
        }
        der.extend_from_slice(value);
    }
    der[1] = (der.len() - 2) as u8;
    Ok(der)
}

fn unavailable() -> HostError {
    HostError::new(
        "TLS_CLIENT_IDENTITY_UNAVAILABLE",
        "Windows client certificate or signing key is unavailable",
    )
}

fn signing_failed() -> Error {
    Error::General("Windows TLS client signature unavailable".into())
}

#[cfg(test)]
pub(super) mod tests;
