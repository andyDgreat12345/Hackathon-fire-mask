export function GET(request:Request){
 return Response.redirect(new URL('/response?view=venue',request.url),307);
}
