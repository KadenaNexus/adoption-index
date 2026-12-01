// Which scoring method the stored history uses. Published history moves from the previous method to the current one only
// through the recorded migration in method-v5-migration.mjs; until then the previous method keeps being published.
import {METHOD_VERSION,PREVIOUS_METHOD_VERSION} from './scoring.mjs';
export const SERVED_METHODS=Object.freeze([METHOD_VERSION,PREVIOUS_METHOD_VERSION]);
export async function activeMethod(db){
 const version=(await db.query('SELECT method_version FROM collection_state WHERE singleton=true')).rows[0]?.method_version;
 if(!SERVED_METHODS.includes(version))throw Object.assign(new Error(`Stored history uses method ${version??'none'}, which this version cannot score`),{code:'METHOD_NOT_SERVED'});
 return version;
}
