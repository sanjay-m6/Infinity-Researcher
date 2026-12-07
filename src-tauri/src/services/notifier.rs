//! Zip archiver for `latex_source.zip` and optional SMTP-over-TLS (port 465) completion notifier.

use std::fs::File;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};

use lettre::message::{header::ContentType, Attachment, Mailbox, MultiPart, SinglePart};
use lettre::transport::smtp::authentication::Credentials;
use lettre::transport::smtp::client::Tls;
use lettre::{AsyncSmtpTransport, AsyncTransport, Message, Tokio1Executor};
use thiserror::Error;
use zip::write::SimpleFileOptions;
use zip::CompressionMethod;

use crate::domain::paper_orchestra::SmtpConfig;

/// Errors raised while creating archives or dispatching SMTP email notifications.
#[derive(Debug, Error)]
pub enum NotifierError {
    #[error("Source directory does not exist: {0}")]
    MissingSourceDir(PathBuf),
    #[error("I/O error in archiver/notifier: {0}")]
    Io(#[from] std::io::Error),
    #[error("Zip compression error: {0}")]
    Zip(#[from] zip::result::ZipError),
    #[error("Invalid email address '{0}': {1}")]
    InvalidAddress(String, String),
    #[error("Failed to build MIME email message: {0}")]
    MessageBuild(String),
    #[error("SMTP delivery error: {0}")]
    Smtp(String),
}

/// Archives relevant LaTeX source files and figures from `latex_dir` into `zip_out`.
pub fn archive_latex_source(latex_dir: &Path, zip_out: &Path) -> Result<PathBuf, NotifierError> {
    if !latex_dir.is_dir() {
        return Err(NotifierError::MissingSourceDir(latex_dir.to_path_buf()));
    }
    if let Some(parent) = zip_out.parent() {
        std::fs::create_dir_all(parent)?;
    }

    let file = File::create(zip_out)?;
    let mut writer = zip::ZipWriter::new(file);
    let options = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);

    add_dir_recursive(latex_dir, latex_dir, &mut writer, options)?;
    writer.finish()?;
    Ok(zip_out.to_path_buf())
}

fn add_dir_recursive(
    base_dir: &Path,
    cur_dir: &Path,
    writer: &mut zip::ZipWriter<File>,
    options: SimpleFileOptions,
) -> Result<(), NotifierError> {
    for entry in std::fs::read_dir(cur_dir)? {
        let entry = entry?;
        let path = entry.path();
        if path.is_dir() {
            add_dir_recursive(base_dir, &path, writer, options)?;
            continue;
        }
        let Ok(rel) = path.strip_prefix(base_dir) else {
            continue;
        };
        let rel_str = rel.to_string_lossy().replace('\\', "/");
        // Skip noisy LaTeX build intermediates that inflate source bundles needlessly
        let skip = rel_str.ends_with(".aux")
            || rel_str.ends_with(".log")
            || rel_str.ends_with(".out")
            || rel_str.ends_with(".bbl")
            || rel_str.ends_with(".blg")
            || rel_str.ends_with(".fls")
            || rel_str.ends_with(".fdb_latexmk");
        if skip {
            continue;
        }

        writer.start_file(rel_str, options)?;
        let mut src = File::open(&path)?;
        let mut buf = Vec::new();
        src.read_to_end(&mut buf)?;
        writer.write_all(&buf)?;
    }
    Ok(())
}

/// Sends a completion notification email with optional PDF / ZIP attachments via SMTPS (port 465).
pub async fn send_completion_notification(
    smtp: &SmtpConfig,
    recipient: &str,
    subject: &str,
    body_text: &str,
    attachments: &[PathBuf],
) -> Result<(), NotifierError> {
    let from_mb: Mailbox = smtp
        .from_email
        .parse()
        .map_err(|e| NotifierError::InvalidAddress(smtp.from_email.clone(), format!("{e}")))?;
    let to_mb: Mailbox = recipient
        .parse()
        .map_err(|e| NotifierError::InvalidAddress(recipient.to_string(), format!("{e}")))?;

    let mut multipart = MultiPart::mixed().singlepart(SinglePart::plain(body_text.to_string()));
    for path in attachments {
        if !path.is_file() {
            continue;
        }
        let filename = path
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("attachment.bin")
            .to_string();
        let bytes = tokio::fs::read(path).await?;
        let mime = if filename.ends_with(".pdf") {
            "application/pdf"
        } else if filename.ends_with(".zip") {
            "application/zip"
        } else {
            "application/octet-stream"
        };
        let content_type = ContentType::parse(mime)
            .map_err(|e| NotifierError::MessageBuild(format!("Invalid MIME type: {e}")))?;
        multipart = multipart.singlepart(Attachment::new(filename).body(bytes, content_type));
    }

    let email = Message::builder()
        .from(from_mb)
        .to(to_mb)
        .subject(subject)
        .multipart(multipart)
        .map_err(|e| NotifierError::MessageBuild(format!("{e}")))?;

    let creds = Credentials::new(smtp.username.clone(), smtp.password.clone());
    let tls_params = lettre::transport::smtp::client::TlsParameters::new(smtp.host.clone())
        .map_err(|e| NotifierError::Smtp(format!("TLS init failed: {e}")))?;

    let builder = if smtp.port == 465 {
        AsyncSmtpTransport::<Tokio1Executor>::builder_dangerous(&smtp.host)
            .port(465)
            .tls(Tls::Wrapper(tls_params))
    } else {
        AsyncSmtpTransport::<Tokio1Executor>::builder_dangerous(&smtp.host)
            .port(smtp.port)
            .tls(Tls::Required(tls_params))
    };

    let mailer = builder.credentials(creds).build();
    mailer
        .send(email)
        .await
        .map_err(|e| NotifierError::Smtp(format!("{e}")))?;
    Ok(())
}
