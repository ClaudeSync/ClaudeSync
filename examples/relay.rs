//! A private relay for tests, or for two people who prefer not to use the public ones:
//! run it on a reachable machine and set CLAUDESYNC_RELAY=http://host:3340 on both computers.
use iroh_relay::server::{RelayConfig, Server, ServerConfig};

#[tokio::main]
async fn main() {
    let mut config: ServerConfig = ServerConfig::default();
    config.relay = Some(RelayConfig::new((std::net::Ipv4Addr::UNSPECIFIED, 3340)));
    let _server = Server::spawn(config).await.unwrap();
    println!("relay on port 3340");
    std::future::pending::<()>().await;
}
