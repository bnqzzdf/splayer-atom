use std::collections::HashMap;

use serde_json::Value;

use super::{page_params, TidalClient};
use crate::catalog_params::{catalog_id, required_id};
use crate::error::StreamingError;

enum CatalogItem {
    Album,
    Artist,
    Playlist,
}

impl CatalogItem {
    fn path(self, params: &HashMap<String, Value>) -> Result<String, StreamingError> {
        let (resource, key) = match self {
            Self::Album => ("albums", "album_id"),
            Self::Artist => ("artists", "artist_id"),
            Self::Playlist => ("playlists", "playlist_id"),
        };
        let id = if matches!(self, Self::Playlist) {
            params
                .get(key)
                .or_else(|| params.get("id"))
                .or_else(|| params.get("uuid"))
                .and_then(Value::as_str)
                .map(str::to_owned)
        } else {
            catalog_id(params, key)
        };
        Ok(format!("{resource}/{}", required_id(id, key)?))
    }
}

impl TidalClient {
    async fn catalog(
        &self,
        params: &HashMap<String, Value>,
        item: CatalogItem,
        collection: Option<&str>,
    ) -> Result<Value, StreamingError> {
        let endpoint = item.path(params)?;
        match collection {
            Some(part) => {
                self.request(&format!("{endpoint}/{part}"), page_params(params, 50), true)
                    .await
            }
            None => self.request(&endpoint, HashMap::new(), true).await,
        }
    }

    pub async fn album_get(
        &self,
        params: &HashMap<String, Value>,
    ) -> Result<Value, StreamingError> {
        self.catalog(params, CatalogItem::Album, None).await
    }

    pub async fn album_get_tracks(
        &self,
        params: &HashMap<String, Value>,
    ) -> Result<Value, StreamingError> {
        self.catalog(params, CatalogItem::Album, Some("tracks"))
            .await
    }

    pub async fn artist_get(
        &self,
        params: &HashMap<String, Value>,
    ) -> Result<Value, StreamingError> {
        self.catalog(params, CatalogItem::Artist, None).await
    }

    pub async fn artist_get_albums(
        &self,
        params: &HashMap<String, Value>,
    ) -> Result<Value, StreamingError> {
        self.catalog(params, CatalogItem::Artist, Some("albums"))
            .await
    }

    pub async fn artist_get_top_tracks(
        &self,
        params: &HashMap<String, Value>,
    ) -> Result<Value, StreamingError> {
        self.catalog(params, CatalogItem::Artist, Some("toptracks"))
            .await
    }

    pub async fn playlist_get(
        &self,
        params: &HashMap<String, Value>,
    ) -> Result<Value, StreamingError> {
        self.catalog(params, CatalogItem::Playlist, None).await
    }

    pub async fn playlist_get_tracks(
        &self,
        params: &HashMap<String, Value>,
    ) -> Result<Value, StreamingError> {
        self.catalog(params, CatalogItem::Playlist, Some("tracks"))
            .await
    }
}
