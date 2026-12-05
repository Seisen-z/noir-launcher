use serde::Serialize;
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Adapter {
    pub name: String,
    pub address: String,
}
#[cfg(windows)]
pub fn adapters() -> Result<Vec<Adapter>, String> {
    use windows_sys::Win32::{
        NetworkManagement::IpHelper::{
            GetAdaptersAddresses, GAA_FLAG_SKIP_ANYCAST, GAA_FLAG_SKIP_DNS_SERVER,
            GAA_FLAG_SKIP_MULTICAST, IP_ADAPTER_ADDRESSES_LH,
        },
        Networking::WinSock::{AF_INET, SOCKADDR_IN},
    };
    let mut size = 0u32;
    let flags = GAA_FLAG_SKIP_ANYCAST | GAA_FLAG_SKIP_MULTICAST | GAA_FLAG_SKIP_DNS_SERVER;
    unsafe {
        GetAdaptersAddresses(
            AF_INET as u32,
            flags,
            std::ptr::null(),
            std::ptr::null_mut(),
            &mut size,
        );
    }
    if size == 0 {
        return Ok(Vec::new());
    }
    let mut buffer = vec![0u64; (size as usize + 7) / 8];
    let first = buffer.as_mut_ptr() as *mut IP_ADAPTER_ADDRESSES_LH;
    let code =
        unsafe { GetAdaptersAddresses(AF_INET as u32, flags, std::ptr::null(), first, &mut size) };
    if code != 0 {
        return Err(format!(
            "Cannot list network adapters (Windows error {code})"
        ));
    }
    let mut result = Vec::new();
    let mut current = first;
    unsafe {
        while !current.is_null() {
            let adapter = &*current;
            if adapter.OperStatus == 1 {
                let mut length = 0;
                while !adapter.FriendlyName.is_null()
                    && length < 1024
                    && *adapter.FriendlyName.add(length) != 0
                {
                    length += 1;
                }
                let name = if adapter.FriendlyName.is_null() {
                    "Network adapter".into()
                } else {
                    String::from_utf16_lossy(std::slice::from_raw_parts(
                        adapter.FriendlyName,
                        length,
                    ))
                };
                let mut unicast = adapter.FirstUnicastAddress;
                while !unicast.is_null() {
                    let entry = &*unicast;
                    let raw = entry.Address.lpSockaddr;
                    if !raw.is_null() && (*raw).sa_family == AF_INET {
                        let address = &*(raw as *const SOCKADDR_IN);
                        let ip =
                            std::net::Ipv4Addr::from(address.sin_addr.S_un.S_addr.to_ne_bytes());
                        if !ip.is_loopback() && !ip.is_unspecified() {
                            result.push(Adapter {
                                name: name.clone(),
                                address: ip.to_string(),
                            });
                        }
                    }
                    unicast = entry.Next;
                }
            }
            current = adapter.Next;
        }
    }
    result.sort_by(|a, b| a.name.cmp(&b.name).then(a.address.cmp(&b.address)));
    result.dedup_by(|a, b| a.address == b.address);
    Ok(result)
}
#[cfg(not(windows))]
pub fn adapters() -> Result<Vec<Adapter>, String> {
    Ok(Vec::new())
}
pub fn available(ip: &str) -> Result<bool, String> {
    if ip.is_empty() {
        return Ok(true);
    }
    Ok(adapters()?.iter().any(|adapter| adapter.address == ip))
}
