import os
import threading
from flask import Blueprint, current_app, flash, redirect, url_for, request, jsonify
from pymongo import MongoClient
from app.services.drive_service import get_drive_service
from googleapiclient.errors import HttpError
from app.blueprints.auth import login_required

downloads_bp = Blueprint("downloads", __name__)

def get_db():
    client = MongoClient(current_app.config["MONGO_URI"])
    return client[current_app.config["MONGO_DB_NAME"]]

def create_drive_folder(service, folder_name, parent_id=None):
    """Creates a folder in Google Drive and returns its ID."""
    file_metadata = {
        'name': folder_name,
        'mimeType': 'application/vnd.google-apps.folder'
    }
    if parent_id:
        file_metadata['parents'] = [parent_id]
        
    folder = service.files().create(body=file_metadata, fields='id, webViewLink').execute()
    return folder

def batch_callback(request_id, response, exception):
    if exception:
        print(f"Error copying file in batch: {exception}")

# ==========================================
# ASYNCHRONOUS BACKGROUND WORKER
# ==========================================
def run_background_sync(app_context, special_id_clean, target_folder_id):
    """Runs in the background to prevent 30-second Gunicorn timeouts."""
    with app_context:
        db = get_db()
        drive_service = get_drive_service()
        
        # Mark as processing in the database
        db["clients"].update_one(
            {"special_id": special_id_clean}, 
            {"$set": {"sync_status": "PROCESSING", "sync_msg": "Analyzing files..."}}
        )

        try:
            client = db["clients"].find_one({"special_id": special_id_clean})
            selections = list(db["selections"].find({"special_id": special_id_clean}))
            
            # 1. Pre-fetch original filenames
            file_names_map = {}
            event_map = {}
            for event in client.get("events", []):
                event_id = event["event_id"]
                event_map[event_id] = event["event_name"]
                folder_id = event.get("folder_id")
                
                if not folder_id: continue
                    
                page_token = None
                while True:
                    results = drive_service.files().list(
                        q=f"'{folder_id}' in parents and trashed = false",
                        fields="nextPageToken, files(id, name)",
                        pageSize=1000, pageToken=page_token
                    ).execute()
                    
                    for f in results.get('files', []):
                        file_names_map[f['id']] = f['name']
                    
                    page_token = results.get('nextPageToken')
                    if not page_token: break

            db["clients"].update_one({"special_id": special_id_clean}, {"$set": {"sync_msg": "Creating root folder..."}})

            # 2. Create Root "Final Selections" Folder
            root_folder_name = f"{client['client_name'].replace(' ', '_')} - Final Selections"
            root_folder = create_drive_folder(drive_service, root_folder_name, parent_id=target_folder_id)
            root_folder_id = root_folder['id']
            root_folder_link = root_folder['webViewLink']

            # 3. Create Subfolders and Execute BATCH Copy
            for sel in selections:
                event_name = event_map.get(sel["event_id"], "Other")
                file_ids = sel.get("selected_file_ids", [])
                
                if not file_ids: continue
                    
                db["clients"].update_one({"special_id": special_id_clean}, {"$set": {"sync_msg": f"Syncing {event_name}..."}})
                
                subfolder = create_drive_folder(drive_service, event_name, parent_id=root_folder_id)
                subfolder_id = subfolder['id']
                
                batch = drive_service.new_batch_http_request(callback=batch_callback)
                request_count = 0
                
                for file_id in file_ids:
                    file_name = file_names_map.get(file_id, f"{file_id}.jpg")
                    body = {
                        'name': file_name,
                        'mimeType': 'application/vnd.google-apps.shortcut',
                        'shortcutDetails': {'targetId': file_id},
                        'parents': [subfolder_id]
                    }
                    
                    batch.add(drive_service.files().create(body=body, fields='id'))
                    request_count += 1
                    
                    if request_count % 100 == 0:
                        batch.execute()
                        batch = drive_service.new_batch_http_request(callback=batch_callback)
                
                if request_count % 100 != 0:
                    batch.execute()

            # 4. Mark as Success!
            db["clients"].update_one({"special_id": special_id_clean}, {"$set": {
                "sync_status": "COMPLETED",
                "sync_link": root_folder_link,
                "sync_msg": "Done!"
            }})

        except Exception as e:
            print(f"Drive Creation Error: {e}")
            db["clients"].update_one({"special_id": special_id_clean}, {"$set": {"sync_msg": "Error occurred. Rolling back..."}})
            
            # AUTOMATED ROLLBACK: If it fails, delete the half-made folder from Drive
            try:
                if 'root_folder_id' in locals():
                    drive_service.files().delete(fileId=root_folder_id).execute()
            except Exception as rollback_e:
                print(f"Rollback failed: {rollback_e}")

            db["clients"].update_one({"special_id": special_id_clean}, {"$set": {
                "sync_status": "ERROR", 
                "sync_msg": "Process failed. Drive folder rolled back safely."
            }})


# ==========================================
# ENDPOINTS
# ==========================================
@downloads_bp.route("/zip/<special_id>", methods=["POST"])
@login_required
def sync_to_drive(special_id):
    special_id_clean = special_id.strip().upper()
    target_folder_id = request.form.get("target_folder_id", "").strip()

    if not target_folder_id:
        return jsonify({"error": "Destination folder link required."}), 400

    db = get_db()
    # Clear the previous result so the dashboard doesn't report an old sync
    result = db["clients"].update_one(
        {"special_id": special_id_clean},
        {"$set": {"sync_status": "PROCESSING", "sync_msg": "Starting...", "sync_link": ""}}
    )
    if not result.matched_count:
        return jsonify({"error": "Client not found"}), 404

    app = current_app._get_current_object()
    thread = threading.Thread(target=run_background_sync, args=(app.app_context(), special_id_clean, target_folder_id))
    thread.start()

    return jsonify({"status": "started"})


@downloads_bp.route("/sync-status/<special_id>", methods=["GET"])
@login_required
def sync_status(special_id):
    """Endpoint for the frontend to poll the background progress."""
    special_id_clean = special_id.strip().upper()
    db = get_db()
    client = db["clients"].find_one({"special_id": special_id_clean})

    if not client:
        return jsonify({"error": "Client not found"}), 404

    return jsonify({
        "status": client.get("sync_status", "IDLE"),
        "message": client.get("sync_msg", ""),
        "link": client.get("sync_link", "")
    })