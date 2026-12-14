use crate::models::search::SearchResultType;

pub const SCORE_EXACT_TITLE: f64 = 1000.0;
pub const SCORE_PREFIX_TITLE: f64 = 800.0;
pub const SCORE_WORD_PREFIX: f64 = 700.0;
pub const SCORE_ACRONYM: f64 = 660.0;
pub const SCORE_ALL_TOKENS: f64 = 580.0;
pub const SCORE_SUBSTRING_TITLE: f64 = 500.0;
pub const SCORE_METADATA_MATCH: f64 = 360.0;
pub const SCORE_FUZZY_BASE: f64 = 200.0;

#[derive(Debug, Clone)]
pub struct ParsedQuery {
    pub raw_lower: String,
    pub folded: String,
    pub tokens: Vec<String>,
    pub compact_folded: String,
}

impl ParsedQuery {
    pub fn parse(raw: &str) -> Self {
        let trimmed = raw.trim();
        let raw_lower = trimmed.to_lowercase();
        let folded = fold_diacritics_lower(trimmed);
        let tokens: Vec<String> = folded
            .split(|c: char| !c.is_alphanumeric())
            .filter(|t| !t.is_empty())
            .map(str::to_string)
            .collect();
        let compact_folded = tokens.join("");
        Self {
            raw_lower,
            folded,
            tokens,
            compact_folded,
        }
    }

    pub fn is_empty(&self) -> bool {
        self.folded.is_empty()
    }
}

/// Normalizes Latin and Vietnamese diacritics to lowercase ASCII equivalents
/// (`tiếng việt` -> `tieng viet`, `đồng hồ` -> `dong ho`) for natural bilingual search.
pub fn fold_diacritics_lower(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for ch in input.chars().flat_map(|c| c.to_lowercase()) {
        let mapped = match ch {
            'á' | 'à' | 'ả' | 'ã' | 'ạ' | 'ă' | 'ắ' | 'ằ' | 'ẳ' | 'ẵ' | 'ặ' | 'â' | 'ấ' | 'ầ'
            | 'ẩ' | 'ẫ' | 'ậ' | 'ä' | 'å' => 'a',
            'đ' => 'd',
            'é' | 'è' | 'ẻ' | 'ẽ' | 'ẹ' | 'ê' | 'ế' | 'ề' | 'ể' | 'ễ' | 'ệ' | 'ë' => {
                'e'
            }
            'í' | 'ì' | 'ỉ' | 'ĩ' | 'ị' | 'î' | 'ï' => 'i',
            'ó' | 'ò' | 'ỏ' | 'õ' | 'ọ' | 'ô' | 'ố' | 'ồ' | 'ổ' | 'ỗ' | 'ộ' | 'ơ' | 'ớ' | 'ờ'
            | 'ở' | 'ỡ' | 'ợ' | 'ö' | 'ø' => 'o',
            'ú' | 'ù' | 'ủ' | 'ũ' | 'ụ' | 'ư' | 'ứ' | 'ừ' | 'ử' | 'ữ' | 'ự' | 'ü' | 'û' => {
                'u'
            }
            'ý' | 'ỳ' | 'ỷ' | 'ỹ' | 'ỵ' | 'ÿ' => 'y',
            'ñ' => 'n',
            'ç' => 'c',
            other => other,
        };
        out.push(mapped);
    }
    out
}

fn title_acronym(title_raw: &str) -> String {
    let mut initials = String::new();
    let mut prev_sep = true;
    for ch in title_raw.chars() {
        if !ch.is_alphanumeric() {
            prev_sep = true;
            continue;
        }
        if prev_sep || ch.is_uppercase() {
            let folded = fold_diacritics_lower(&ch.to_string());
            initials.push_str(&folded);
        }
        prev_sep = false;
    }
    initials
}

fn ordered_subsequence_ratio(needle: &str, haystack: &str) -> Option<f64> {
    if needle.len() < 2 || needle.len() > haystack.len() {
        return None;
    }
    let mut n_chars = needle.chars().peekable();
    let mut first_hit: Option<usize> = None;
    let mut last_hit: usize = 0;
    let mut matched = 0usize;
    let mut total_hay = 0usize;

    for (idx, h_ch) in haystack.chars().enumerate() {
        total_hay = idx + 1;
        if let Some(&n_ch) = n_chars.peek() {
            if h_ch == n_ch {
                if first_hit.is_none() {
                    first_hit = Some(idx);
                }
                last_hit = idx;
                matched += 1;
                n_chars.next();
            }
        }
    }
    if n_chars.peek().is_some() || matched == 0 || total_hay == 0 {
        return None;
    }
    let span = (last_hit - first_hit.unwrap_or(0) + 1) as f64;
    let compactness = (matched as f64 / span).clamp(0.0, 1.0);
    // Reject overly sparse matches on very long filenames.
    if compactness < 0.28 {
        return None;
    }
    Some(compactness)
}

/// Computes a deterministic, explainable relevance score for a candidate result.
/// Returns `None` when the item does not match `query`.
pub fn score_candidate(
    query: &ParsedQuery,
    title: &str,
    subtitle: Option<&str>,
    extra_keywords: &[&str],
    result_type: SearchResultType,
) -> Option<f64> {
    if query.is_empty() {
        return None;
    }

    let title_raw_lower = title.trim().to_lowercase();
    let title_folded = fold_diacritics_lower(title.trim());
    let title_tokens: Vec<&str> = title_folded
        .split(|c: char| !c.is_alphanumeric())
        .filter(|t| !t.is_empty())
        .collect();
    let acronym = title_acronym(title.trim());

    let mut base_score: Option<f64> = None;

    if title_folded == query.folded {
        base_score = Some(SCORE_EXACT_TITLE);
    } else if title_folded.starts_with(&query.folded) {
        let len_penalty = (title_folded.len().saturating_sub(query.folded.len()) as f64) * 0.25;
        base_score = Some((SCORE_PREFIX_TITLE - len_penalty).max(SCORE_WORD_PREFIX + 10.0));
    } else if !query.tokens.is_empty()
        && title_tokens
            .iter()
            .any(|tok| tok.starts_with(&query.folded))
    {
        base_score = Some(SCORE_WORD_PREFIX);
    } else if query.compact_folded.len() >= 2 && acronym.starts_with(&query.compact_folded) {
        base_score = Some(SCORE_ACRONYM);
    } else if query.tokens.len() > 1
        && query
            .tokens
            .iter()
            .all(|qt| title_tokens.iter().any(|tt| tt.starts_with(qt)) || title_folded.contains(qt))
    {
        base_score = Some(SCORE_ALL_TOKENS);
    } else if title_folded.contains(&query.folded) {
        base_score = Some(SCORE_SUBSTRING_TITLE);
    } else {
        // Check metadata/keywords/subtitle next
        let sub_folded = subtitle.map(fold_diacritics_lower).unwrap_or_default();
        let kw_hit = extra_keywords.iter().any(|kw| {
            let kf = fold_diacritics_lower(kw);
            kf == query.folded
                || kf.starts_with(&query.folded)
                || (!query.tokens.is_empty()
                    && query.tokens.iter().all(|qt| kf.contains(qt.as_str())))
        });
        let sub_hit = !sub_folded.is_empty()
            && (sub_folded.contains(&query.folded)
                || (!query.tokens.is_empty()
                    && query
                        .tokens
                        .iter()
                        .all(|qt| sub_folded.contains(qt.as_str()))));

        if kw_hit || sub_hit {
            base_score = Some(SCORE_METADATA_MATCH);
        } else if let Some(ratio) = ordered_subsequence_ratio(&query.compact_folded, &title_folded)
        {
            base_score = Some(SCORE_FUZZY_BASE + ratio * 80.0);
        }
    }

    let mut score = base_score?;
    // Small tie-breakers: exact diacritic match + crisp category precedence for ambiguous queries
    if title_raw_lower.contains(&query.raw_lower) {
        score += 15.0;
    }
    score += match result_type {
        SearchResultType::Application => 24.0,
        SearchResultType::Setting => 16.0,
        SearchResultType::Folder => 8.0,
        SearchResultType::File => 0.0,
    };
    Some(score)
}
